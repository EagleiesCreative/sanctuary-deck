//! A local WebSocket the operator window sends its network-output pictures through.
//!
//! An NDI, OMT or stream picture is about 8 MB at 1080p, up to 30 times a second. Tauri's
//! command channel copies large bodies slowly on Windows (WebView2), which made NDI outputs lag
//! there; a WebSocket on 127.0.0.1 carries the same bytes through the browser's own network code.
//! Only this computer can reach it, and only with the secret in its URL.
//!
//! Each binary message is: 4-byte little-endian header length, a JSON header
//! (`{"source","transport","w","h"}`), then the RGBA rows. The server answers each with a text
//! message, "ok" or the error, so the window sends one picture at a time.

use std::collections::hash_map::RandomState;
use std::hash::{BuildHasher, Hasher};
use std::sync::OnceLock;

use axum::{
    Router,
    extract::{
        Query,
        ws::{Message, WebSocket, WebSocketUpgrade},
    },
    response::{IntoResponse, Response},
    routing::get,
};
use serde::Deserialize;
use tokio::net::TcpListener;

#[derive(Deserialize)]
struct Header {
    source: String,
    #[serde(default)]
    transport: String,
    w: u32,
    h: u32,
    /// How long drawing and reading back the picture took, in ms.
    #[serde(default)]
    ms: Option<f32>,
}

#[derive(Deserialize)]
struct Auth {
    key: String,
}

static URL: OnceLock<Result<String, String>> = OnceLock::new();
static KEY: OnceLock<String> = OnceLock::new();

/// A secret nobody else on this computer can guess: two randomly seeded hashes.
fn secret() -> String {
    let part = || {
        let mut h = RandomState::new().build_hasher();
        h.write_u128(
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_nanos())
                .unwrap_or(0),
        );
        h.finish()
    };
    format!("{:016x}{:016x}", part(), part())
}

/// Splits one message into its header and pixels.
fn parse(msg: &[u8]) -> Result<(Header, &[u8]), String> {
    let len = msg
        .get(..4)
        .map(|b| u32::from_le_bytes([b[0], b[1], b[2], b[3]]) as usize)
        .ok_or("short picture message")?;
    let head = msg.get(4..4 + len).ok_or("short picture header")?;
    let header: Header =
        serde_json::from_slice(head).map_err(|e| format!("bad picture header: {e}"))?;
    Ok((header, &msg[4 + len..]))
}

/// Hands one picture to the transport its header names.
fn deliver(msg: &[u8]) -> Result<(), String> {
    let (h, pixels) = parse(msg)?;
    let rgba = pixels.to_vec();
    if let Some(ms) = h.ms {
        match h.transport.as_str() {
            "omt" => crate::omt::note_draw(&h.source, ms),
            "ndi" | "" => crate::ndi::note_draw(&h.source, ms),
            _ => {}
        }
    }
    match h.transport.as_str() {
        "stream" => crate::stream::set_frame(h.w, h.h, rgba),
        "omt" => crate::omt::set_frame(&h.source, h.w, h.h, rgba),
        _ => crate::ndi::set_frame(&h.source, h.w, h.h, rgba),
    }
}

async fn connect(ws: WebSocketUpgrade, Query(auth): Query<Auth>) -> Response {
    if KEY.get().map(String::as_str) != Some(auth.key.as_str()) {
        return axum::http::StatusCode::FORBIDDEN.into_response();
    }
    ws.max_message_size(64 << 20)
        .max_frame_size(64 << 20)
        .on_upgrade(serve)
}

async fn serve(mut socket: WebSocket) {
    while let Some(Ok(msg)) = socket.recv().await {
        let reply = match msg {
            Message::Binary(bytes) => {
                match tokio::task::spawn_blocking(move || deliver(&bytes)).await {
                    Ok(Ok(())) => "ok".to_string(),
                    Ok(Err(e)) => e,
                    Err(e) => e.to_string(),
                }
            }
            Message::Close(_) => break,
            _ => continue,
        };
        if socket.send(Message::Text(reply.into())).await.is_err() {
            break;
        }
    }
}

async fn start() -> Result<String, String> {
    let listener = TcpListener::bind(("127.0.0.1", 0))
        .await
        .map_err(|e| format!("could not open the picture channel: {e}"))?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();
    let key = KEY.get_or_init(secret);
    let router = Router::new().route("/frames", get(connect));
    tauri::async_runtime::spawn(async move {
        let _ = axum::serve(listener, router).await;
    });
    Ok(format!("ws://127.0.0.1:{port}/frames?key={key}"))
}

/// The socket's address, starting it the first time.
pub async fn url() -> Result<String, String> {
    if let Some(u) = URL.get() {
        return u.clone();
    }
    let u = start().await;
    // Two callers at once: the first one's server is the one kept.
    URL.get_or_init(|| u).clone()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn message(header: &str, pixels: &[u8]) -> Vec<u8> {
        let mut m = (header.len() as u32).to_le_bytes().to_vec();
        m.extend_from_slice(header.as_bytes());
        m.extend_from_slice(pixels);
        m
    }

    #[test]
    fn reads_the_header_and_pixels() {
        let m = message(
            r#"{"source":"a","transport":"omt","w":1,"h":1}"#,
            &[1, 2, 3, 4],
        );
        let (h, px) = parse(&m).unwrap();
        assert_eq!(
            (h.source.as_str(), h.transport.as_str(), h.w, h.h),
            ("a", "omt", 1, 1)
        );
        assert_eq!(px, [1, 2, 3, 4]);
    }

    #[test]
    fn refuses_broken_messages() {
        assert!(parse(&[1, 0]).is_err());
        assert!(parse(&message("{nope", &[])).is_err());
        let mut m = message(r#"{"source":"a","w":1,"h":1}"#, &[]);
        m[0] = 200;
        assert!(parse(&m).is_err());
    }

    #[test]
    fn secrets_differ() {
        assert_ne!(secret(), secret());
        assert_eq!(secret().len(), 32);
    }
}
