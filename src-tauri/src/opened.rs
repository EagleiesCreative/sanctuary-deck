//! Files opened with Sanctuary Deck: double-clicking a Sanctuary Bundle (.snct).
//!
//! macOS hands them to the running app as an `Opened` event. Windows and Linux start the program
//! with the file as an argument; when Sanctuary Deck is already running, that second copy passes
//! the file to the first over a local socket and quits, so the library is never open twice.
//! Either way the paths wait here until the operator window takes them (`take`), and a
//! `files-opened` event tells it to look.

use std::io::{BufRead, BufReader, Write};
use std::net::{Ipv4Addr, SocketAddr, TcpListener, TcpStream};
use std::path::Path;
use std::sync::Mutex;
use std::time::Duration;

use tauri::{AppHandle, Emitter, Manager};

/// Where the running copy listens for files from a second launch (this computer only).
const PORT: u16 = 47_217;
/// What both sides say first, so a stranger on that port is never mistaken for Sanctuary Deck.
const HELLO: &str = "SANCTUARY-DECK-OPEN 1";

static PENDING: Mutex<Vec<String>> = Mutex::new(Vec::new());

/// Only bundles that exist are taken.
fn wanted(path: &str) -> bool {
    let p = Path::new(path);
    p.extension()
        .is_some_and(|e| e.eq_ignore_ascii_case("snct"))
        && p.is_file()
}

/// The bundles among a program's arguments.
pub fn from_args(args: impl IntoIterator<Item = String>) -> Vec<String> {
    args.into_iter().skip(1).filter(|a| wanted(a)).collect()
}

/// Queues files for the operator window and tells it, bringing the window forward.
pub fn add(app: &AppHandle, paths: Vec<String>) {
    let paths: Vec<String> = paths.into_iter().filter(|p| wanted(p)).collect();
    if paths.is_empty() {
        return;
    }
    crate::senders::lock(&PENDING).extend(paths);
    let _ = app.emit("files-opened", ());
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.set_focus();
    }
}

/// The files waiting to be imported; each is handed out once.
pub fn take() -> Vec<String> {
    std::mem::take(&mut *crate::senders::lock(&PENDING))
}

/// Queues files given at launch, before the window exists.
pub fn queue_at_launch(paths: Vec<String>) {
    crate::senders::lock(&PENDING).extend(paths);
}

/// A second launch with files: gives them to the copy already running. True when it took them,
/// and this copy should quit.
pub fn hand_to_running(paths: &[String]) -> bool {
    if paths.is_empty() {
        return false;
    }
    let addr = SocketAddr::from((Ipv4Addr::LOCALHOST, PORT));
    let Ok(stream) = TcpStream::connect_timeout(&addr, Duration::from_millis(400)) else {
        return false;
    };
    let _ = stream.set_read_timeout(Some(Duration::from_secs(3)));
    let mut w = &stream;
    let mut msg = format!("{HELLO}\n");
    for p in paths {
        msg.push_str(p);
        msg.push('\n');
    }
    msg.push('\n');
    if w.write_all(msg.as_bytes()).is_err() {
        return false;
    }
    let mut reply = String::new();
    BufReader::new(&stream).read_line(&mut reply).is_ok() && reply.trim() == HELLO
}

/// Listens for files from later launches (Windows and Linux).
pub fn listen(app: AppHandle) {
    let Ok(listener) = TcpListener::bind((Ipv4Addr::LOCALHOST, PORT)) else {
        // Something else has the port: double-clicks while running start a second copy instead.
        return;
    };
    std::thread::spawn(move || {
        for stream in listener.incoming().flatten() {
            let _ = stream.set_read_timeout(Some(Duration::from_secs(3)));
            let mut lines = BufReader::new(&stream).lines();
            if lines.next().and_then(Result::ok).as_deref() != Some(HELLO) {
                continue;
            }
            let paths: Vec<String> = lines
                .map_while(Result::ok)
                .take_while(|l| !l.is_empty())
                .take(64)
                .collect();
            let _ = (&stream).write_all(format!("{HELLO}\n").as_bytes());
            add(&app, paths);
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_existing_bundles_count() {
        let dir = std::env::temp_dir().join(format!("snct-open-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let b = dir.join("Hymns.SNCT");
        std::fs::write(&b, "x").unwrap();
        let b = b.to_string_lossy().into_owned();
        let args = vec![
            "app.exe".into(),
            b.clone(),
            "--flag".into(),
            dir.join("gone.snct").to_string_lossy().into_owned(),
        ];
        assert_eq!(from_args(args), vec![b]);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
