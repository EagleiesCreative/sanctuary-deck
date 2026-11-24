//! Phone remote: a small web server on the local network that serves a remote-control page.
//!
//! A phone connects over a WebSocket with a 4-digit PIN (built into the QR code). The operator
//! window publishes its state (what's live, what's next, the playlist) and the server forwards it
//! to every phone; button presses come back as a closed set of commands that are re-emitted to the
//! operator window. Nothing here touches slides directly: the operator window stays in charge.

use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{Duration, Instant};

use axum::{
    Router,
    extract::{
        Query, State,
        ws::{Message, WebSocket, WebSocketUpgrade},
    },
    http::{StatusCode, header},
    response::{IntoResponse, Response},
    routing::get,
};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter};
use tokio::net::TcpListener;
use tokio::sync::{oneshot, watch};

/// Preferred port; if it's taken another free port is used (the QR code always shows the real one).
pub const REMOTE_PORT: u16 = 5175;
/// Wrong PINs allowed before the remote stops accepting any PIN for `LOCK`.
const MAX_FAILS: u32 = 10;
const LOCK: Duration = Duration::from_secs(60);
/// Commands from a phone are tiny; anything bigger is ignored.
const MAX_FRAME: usize = 256;
/// Largest state the operator window may publish.
pub const MAX_STATE: usize = 256 * 1024;
const PAGE: &str = include_str!("../remote/index.html");

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

pub fn valid_pin(pin: &str) -> bool {
    pin.len() == 4 && pin.bytes().all(|b| b.is_ascii_digit())
}

/// A fresh 4-digit PIN. Not cryptographic, and it doesn't need to be: guesses are rate-limited and
/// the remote only listens on the local network.
pub fn new_pin() -> String {
    use std::hash::{BuildHasher, Hasher};
    static COUNTER: AtomicUsize = AtomicUsize::new(0);
    let mut h = std::collections::hash_map::RandomState::new().build_hasher();
    h.write_usize(COUNTER.fetch_add(1, Ordering::Relaxed));
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    h.write_u128(nanos);
    format!("{:04}", h.finish() % 10_000)
}

/// Compares PINs without stopping at the first difference, so timing reveals nothing.
fn pins_equal(a: &str, b: &str) -> bool {
    a.len() == b.len()
        && a.bytes()
            .zip(b.bytes())
            .fold(0u8, |acc, (x, y)| acc | (x ^ y))
            == 0
}

/// Counts wrong PINs; after `MAX_FAILS` every attempt is refused for `LOCK`.
#[derive(Default)]
pub struct Attempts {
    fails: u32,
    locked_until: Option<Instant>,
}

impl Attempts {
    /// Records an attempt; returns whether it is accepted.
    pub fn check(&mut self, ok: bool, now: Instant) -> bool {
        if let Some(until) = self.locked_until {
            if now < until {
                return false;
            }
            self.locked_until = None;
            self.fails = 0;
        }
        if ok {
            self.fails = 0;
            return true;
        }
        self.fails += 1;
        if self.fails >= MAX_FAILS {
            self.locked_until = Some(now + LOCK);
        }
        false
    }
}

/// Everything a phone may ask for. Anything else fails to parse and is dropped.
#[derive(Deserialize, Serialize, Debug, PartialEq, Eq)]
#[serde(tag = "cmd", rename_all = "lowercase")]
pub enum Command {
    Next,
    Prev,
    Clear,
    Blackout,
    /// Show `slide` of playlist entry `item`.
    Go {
        item: usize,
        slide: usize,
    },
}

pub fn qr_svg(text: &str) -> Result<String, String> {
    let code = qrcode::QrCode::new(text.as_bytes()).map_err(|e| e.to_string())?;
    Ok(code
        .render::<qrcode::render::svg::Color>()
        .min_dimensions(200, 200)
        .build())
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Info {
    pub url: String,
    pub pin: String,
    /// QR code for the URL with the PIN built in.
    pub qr_svg: String,
    pub clients: usize,
    /// The same server on the computer's other network addresses (VPN, second adapter…).
    pub other_urls: Vec<String>,
}

struct Shared {
    app: AppHandle,
    pin: Mutex<String>,
    attempts: Mutex<Attempts>,
    state: watch::Receiver<String>,
    /// Bumped to disconnect every phone (new PIN or remote turned off).
    kick: watch::Receiver<u64>,
    clients: AtomicUsize,
}

struct Remote {
    shared: Arc<Shared>,
    state_tx: watch::Sender<String>,
    kick_tx: watch::Sender<u64>,
    shutdown: Option<oneshot::Sender<()>>,
    url: String,
    other_urls: Vec<String>,
}

static REMOTE: Mutex<Option<Remote>> = Mutex::new(None);

fn info(r: &Remote) -> Info {
    let pin = lock(&r.shared.pin).clone();
    Info {
        url: r.url.clone(),
        qr_svg: qr_svg(&format!("{}?pin={pin}", r.url)).unwrap_or_default(),
        pin,
        clients: r.shared.clients.load(Ordering::SeqCst),
        other_urls: r.other_urls.clone(),
    }
}

/// Starts the server, or, if it's already running, switches it to `pin` (disconnecting phones
/// that used the old one).
pub async fn start(app: AppHandle, pin: String) -> Result<Info, String> {
    if let Some(r) = lock(&REMOTE).as_ref() {
        let changed = *lock(&r.shared.pin) != pin;
        if changed {
            *lock(&r.shared.pin) = pin;
            *lock(&r.shared.attempts) = Attempts::default();
            r.kick_tx.send_modify(|n| *n += 1);
        }
        return Ok(info(r));
    }

    let listener = match TcpListener::bind(("0.0.0.0", REMOTE_PORT)).await {
        Ok(l) => l,
        Err(_) => TcpListener::bind(("0.0.0.0", 0))
            .await
            .map_err(|e| format!("could not start the remote: {e}"))?,
    };
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();
    let ip = local_ip_address::local_ip()
        .map(|i| i.to_string())
        .unwrap_or_else(|_| "127.0.0.1".into());
    let other_urls = local_ip_address::list_afinet_netifas()
        .unwrap_or_default()
        .into_iter()
        .map(|(_, addr)| addr)
        .filter(|a| a.is_ipv4() && !a.is_loopback() && a.to_string() != ip)
        .map(|a| format!("http://{a}:{port}/"))
        .collect();

    let (state_tx, state_rx) = watch::channel(String::from("null"));
    let (kick_tx, kick_rx) = watch::channel(0u64);
    let (shutdown_tx, shutdown_rx) = oneshot::channel::<()>();
    let shared = Arc::new(Shared {
        app,
        pin: Mutex::new(pin),
        attempts: Mutex::new(Attempts::default()),
        state: state_rx,
        kick: kick_rx,
        clients: AtomicUsize::new(0),
    });
    let router = Router::new()
        .route("/", get(page))
        .route("/ws", get(connect))
        .with_state(shared.clone());
    tauri::async_runtime::spawn(async move {
        let _ = axum::serve(listener, router)
            .with_graceful_shutdown(async {
                let _ = shutdown_rx.await;
            })
            .await;
    });

    let remote = Remote {
        shared,
        state_tx,
        kick_tx,
        shutdown: Some(shutdown_tx),
        url: format!("http://{ip}:{port}/"),
        other_urls,
    };
    let out = info(&remote);
    *lock(&REMOTE) = Some(remote);
    Ok(out)
}

/// Disconnects every phone and stops the server.
pub fn stop() {
    if let Some(mut r) = lock(&REMOTE).take() {
        r.kick_tx.send_modify(|n| *n += 1);
        if let Some(tx) = r.shutdown.take() {
            let _ = tx.send(());
        }
    }
}

pub fn status() -> Option<Info> {
    lock(&REMOTE).as_ref().map(info)
}

/// The operator window's latest state; sent to every connected phone. Ignored when the remote is off.
pub fn publish(state: String) {
    if let Some(r) = lock(&REMOTE).as_ref() {
        r.state_tx.send_replace(state);
    }
}

async fn page() -> Response {
    (
        [
            (header::CONTENT_TYPE, "text/html; charset=utf-8"),
            (header::CACHE_CONTROL, "no-store"),
        ],
        PAGE,
    )
        .into_response()
}

#[derive(Deserialize)]
struct Pin {
    pin: Option<String>,
}

async fn connect(
    ws: WebSocketUpgrade,
    Query(q): Query<Pin>,
    State(s): State<Arc<Shared>>,
) -> Response {
    let ok = q
        .pin
        .as_deref()
        .is_some_and(|p| pins_equal(p, &lock(&s.pin)));
    let accepted = lock(&s.attempts).check(ok, Instant::now());
    if !accepted {
        return StatusCode::UNAUTHORIZED.into_response();
    }
    ws.on_upgrade(move |socket| client(socket, s))
}

fn count(s: &Shared, delta: isize) {
    let n = if delta > 0 {
        s.clients.fetch_add(1, Ordering::SeqCst) + 1
    } else {
        s.clients.fetch_sub(1, Ordering::SeqCst).saturating_sub(1)
    };
    let _ = s.app.emit("remote-clients", n);
}

/// One phone: sends it every state change, forwards its commands, until it leaves or is kicked.
async fn client(mut socket: WebSocket, s: Arc<Shared>) {
    count(&s, 1);
    let mut state = s.state.clone();
    let mut kick = s.kick.clone();
    kick.mark_unchanged();
    let first = state.borrow_and_update().clone();
    if socket.send(Message::Text(first.into())).await.is_ok() {
        loop {
            tokio::select! {
                changed = state.changed() => {
                    if changed.is_err() {
                        break;
                    }
                    let msg = state.borrow_and_update().clone();
                    if socket.send(Message::Text(msg.into())).await.is_err() {
                        break;
                    }
                }
                _ = kick.changed() => break,
                incoming = socket.recv() => match incoming {
                    Some(Ok(Message::Text(text))) => {
                        if text.len() <= MAX_FRAME
                            && let Ok(cmd) = serde_json::from_str::<Command>(text.as_str())
                            && let Ok(json) = serde_json::to_string(&cmd)
                        {
                            let _ = s.app.emit_to("main", "remote", json);
                        }
                    }
                    Some(Ok(Message::Close(_))) | Some(Err(_)) | None => break,
                    Some(Ok(_)) => {}
                },
            }
        }
    }
    let _ = socket.send(Message::Close(None)).await;
    count(&s, -1);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pin_rules() {
        assert!(valid_pin("4821"));
        assert!(valid_pin("0007"));
        assert!(!valid_pin("482"));
        assert!(!valid_pin("48a1"));
        assert!(!valid_pin("48210"));
        assert!(!valid_pin("١٢٣٤")); // non-ASCII digits
    }

    #[test]
    fn new_pins_are_valid() {
        for _ in 0..100 {
            assert!(valid_pin(&new_pin()));
        }
    }

    #[test]
    fn pin_comparison() {
        assert!(pins_equal("4821", "4821"));
        assert!(!pins_equal("4821", "4822"));
        assert!(!pins_equal("4821", "482"));
    }

    #[test]
    fn locks_after_too_many_wrong_pins() {
        let mut a = Attempts::default();
        let t0 = Instant::now();
        for _ in 0..MAX_FAILS {
            assert!(!a.check(false, t0));
        }
        // Even the right PIN is refused while locked.
        assert!(!a.check(true, t0 + Duration::from_secs(1)));
        // After the lock it works again.
        assert!(a.check(true, t0 + LOCK + Duration::from_secs(1)));
    }

    #[test]
    fn success_resets_the_count() {
        let mut a = Attempts::default();
        let t0 = Instant::now();
        for _ in 0..MAX_FAILS - 1 {
            a.check(false, t0);
        }
        assert!(a.check(true, t0));
        for _ in 0..MAX_FAILS - 1 {
            a.check(false, t0);
        }
        assert!(a.check(true, t0), "count restarted after the success");
    }

    #[test]
    fn commands_are_a_closed_set() {
        let p = |s: &str| serde_json::from_str::<Command>(s);
        assert_eq!(p(r#"{"cmd":"next"}"#).unwrap(), Command::Next);
        assert_eq!(
            p(r#"{"cmd":"go","item":2,"slide":0}"#).unwrap(),
            Command::Go { item: 2, slide: 0 }
        );
        assert!(p(r#"{"cmd":"rm -rf"}"#).is_err());
        assert!(p(r#"{"cmd":"go"}"#).is_err());
        assert!(p(r#"{"cmd":"go","item":-1,"slide":0}"#).is_err());
        assert!(p("not json").is_err());
    }

    #[test]
    fn qr_is_svg() {
        let svg = qr_svg("http://192.168.1.20:5175/?pin=4821").unwrap();
        assert!(svg.starts_with("<?xml") || svg.starts_with("<svg"));
    }
}
