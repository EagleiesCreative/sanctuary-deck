//! The network outputs' sender threads, shared by the NDI and OMT transports.
//!
//! Each output that is on has its own thread, which re-sends the latest picture at the
//! transport's own pace (its frame rate, 29.97 fps unless chosen), so receivers see a steady stream while the operator window
//! only hands over a picture when something changes. Only the thread body differs per
//! transport; starting, stopping and swapping pictures is the same.

use std::sync::atomic::{AtomicBool, AtomicI32, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::thread::JoinHandle;

use serde::{Deserialize, Serialize};

/// At most this many outputs send at once per transport (each is its own sender thread).
pub const MAX_SOURCES: usize = 8;
const MAX_W: u32 = 3840;
const MAX_H: u32 = 2160;
const BLANK_W: u32 = 1920;
const BLANK_H: u32 = 1080;

/// Pictures per second as a fraction, e.g. 30000/1001 for 29.97.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize)]
pub struct Rate {
    pub n: i32,
    pub d: i32,
}

/// 29.97 fps, what vMix and most switchers run at.
pub const DEFAULT_RATE: Rate = Rate { n: 30000, d: 1001 };

impl Default for Rate {
    fn default() -> Self {
        DEFAULT_RATE
    }
}

impl Rate {
    /// The rate if it is a sane one (1 to 120 fps), otherwise 29.97.
    pub fn checked(self) -> Self {
        let ok = self.n > 0 && self.d > 0 && self.n / self.d <= 120 && self.n >= self.d;
        if ok { self } else { DEFAULT_RATE }
    }

    /// How long one picture lasts.
    pub fn period(self) -> std::time::Duration {
        std::time::Duration::from_secs(self.d as u64) / self.n as u32
    }
}

/// One output that should be sending: its id in the outputs list, the name receivers see, and
/// its frame rate.
#[derive(Clone, Debug, Deserialize)]
pub struct Spec {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub rate: Rate,
}

/// One RGBA picture, rows packed tightly.
pub struct Frame {
    pub w: u32,
    pub h: u32,
    pub rgba: Vec<u8>,
}

impl Frame {
    /// A transparent picture to send before the first real one arrives.
    pub fn blank() -> Self {
        Self {
            w: BLANK_W,
            h: BLANK_H,
            rgba: vec![0; BLANK_W as usize * BLANK_H as usize * 4],
        }
    }
}

/// What a sender thread is given: the picture to send (swapped in by the frontend), a stop flag,
/// and where to report how many receivers are connected.
pub struct Feed {
    /// Pictures per second to send at.
    pub rate: Rate,
    frame: Arc<Mutex<Option<Arc<Frame>>>>,
    stop: Arc<AtomicBool>,
    connections: Arc<AtomicI32>,
}

impl Feed {
    pub fn stopped(&self) -> bool {
        self.stop.load(Ordering::Relaxed)
    }

    /// The picture to send now. A clone of the Arc, so the frontend can swap in a new one while
    /// this one is being sent.
    pub fn current(&self) -> Option<Arc<Frame>> {
        lock(&self.frame).clone()
    }

    pub fn set_connections(&self, n: i32) {
        self.connections.store(n.max(0), Ordering::Relaxed);
    }
}

struct Source {
    /// The output's id in the frontend's outputs list.
    id: String,
    /// The name receivers see.
    name: String,
    rate: Rate,
    frame: Arc<Mutex<Option<Arc<Frame>>>>,
    stop: Arc<AtomicBool>,
    connections: Arc<AtomicI32>,
    thread: JoinHandle<()>,
}

pub fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

/// Checks a frame from the frontend: a sane size and exactly `w*h*4` bytes.
pub fn check_frame(w: u32, h: u32, len: usize) -> Result<(), String> {
    if w == 0 || h == 0 || w > MAX_W || h > MAX_H {
        return Err(format!("bad frame size {w}x{h}"));
    }
    let want = w as usize * h as usize * 4;
    if len != want {
        return Err(format!("expected {want} bytes for {w}x{h}, got {len}"));
    }
    Ok(())
}

#[derive(Serialize)]
pub struct SourceStatus {
    pub id: String,
    pub name: String,
    pub connections: i32,
}

#[derive(Serialize)]
pub struct Status {
    pub available: bool,
    pub error: Option<String>,
    pub running: bool,
    /// Receivers connected, summed over all sources.
    pub connections: i32,
    pub sources: Vec<SourceStatus>,
}

/// The running senders of one transport.
pub struct Senders {
    /// "NDI" or "OMT", for messages and thread names.
    label: &'static str,
    running: Mutex<Vec<Source>>,
}

impl Senders {
    pub const fn new(label: &'static str) -> Self {
        Self {
            label,
            running: Mutex::new(Vec::new()),
        }
    }

    /// Makes the running senders match `want` (output id, source name): stops the ones no longer
    /// wanted or renamed, starts the new ones with `run(name, feed)` on their own thread, and
    /// leaves the rest sending undisturbed.
    pub fn set<F>(&self, want: Vec<Spec>, run: F) -> Result<(), String>
    where
        F: Fn(String, Feed) + Clone + Send + 'static,
    {
        if want.len() > MAX_SOURCES {
            return Err(format!(
                "at most {MAX_SOURCES} {} outputs can send at once",
                self.label
            ));
        }
        let gone: Vec<Source> = {
            let mut running = lock(&self.running);
            let (keep, gone): (Vec<Source>, Vec<Source>) =
                std::mem::take(&mut *running).into_iter().partition(|s| {
                    want.iter()
                        .any(|w| w.id == s.id && w.name == s.name && w.rate.checked() == s.rate)
                });
            *running = keep;
            for Spec { id, name, rate } in &want {
                let rate = rate.checked();
                if running.iter().any(|s| s.id == *id) {
                    continue;
                }
                let feed = Feed {
                    rate,
                    frame: Arc::new(Mutex::new(None)),
                    stop: Arc::new(AtomicBool::new(false)),
                    connections: Arc::new(AtomicI32::new(0)),
                };
                let (frame, stop, connections) = (
                    feed.frame.clone(),
                    feed.stop.clone(),
                    feed.connections.clone(),
                );
                let (run, n) = (run.clone(), name.clone());
                let thread = std::thread::Builder::new()
                    .name(format!("{}-{id}", self.label.to_lowercase()))
                    .spawn(move || run(n, feed))
                    .map_err(|e| e.to_string())?;
                running.push(Source {
                    id: id.clone(),
                    name: name.clone(),
                    rate,
                    frame,
                    stop,
                    connections,
                    thread,
                });
            }
            gone
        };
        // Joined outside the lock: a sender can take a moment to finish its last frame.
        join(gone);
        Ok(())
    }

    /// Stops every source; receivers drop them within a few seconds.
    pub fn stop(&self) {
        let all = std::mem::take(&mut *lock(&self.running));
        join(all);
    }

    /// Hands a new picture to an output's sender. Ignored when that sender isn't running (a
    /// frame can still be in flight when the operator switches it off).
    pub fn set_frame(&self, source: &str, w: u32, h: u32, rgba: Vec<u8>) -> Result<(), String> {
        check_frame(w, h, rgba.len())?;
        let running = lock(&self.running);
        if let Some(s) = running.iter().find(|s| s.id == source) {
            *lock(&s.frame) = Some(Arc::new(Frame { w, h, rgba }));
        }
        Ok(())
    }

    /// The names receivers see for the running sources.
    pub fn names(&self) -> Vec<String> {
        lock(&self.running).iter().map(|s| s.name.clone()).collect()
    }

    /// The status, given whether the transport's library loaded.
    pub fn status(&self, loaded: Result<(), String>) -> Status {
        let running = lock(&self.running);
        let sources: Vec<SourceStatus> = running
            .iter()
            .map(|s| SourceStatus {
                id: s.id.clone(),
                name: s.name.clone(),
                connections: s.connections.load(Ordering::Relaxed),
            })
            .collect();
        Status {
            available: loaded.is_ok(),
            error: loaded.err(),
            running: !running.is_empty(),
            connections: sources.iter().map(|s| s.connections).sum(),
            sources,
        }
    }
}

fn join(sources: Vec<Source>) {
    for s in &sources {
        s.stop.store(true, Ordering::Relaxed);
    }
    for s in sources {
        let _ = s.thread.join();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;

    #[test]
    fn frame_checks() {
        assert!(check_frame(1920, 1080, 1920 * 1080 * 4).is_ok());
        assert!(check_frame(2, 2, 16).is_ok());
        assert!(check_frame(2, 2, 15).is_err());
        assert!(check_frame(7680, 4320, 7680 * 4320 * 4).is_err());
        assert!(check_frame(0, 2, 0).is_err());
    }

    #[test]
    fn too_many_sources_are_refused() {
        let s = Senders::new("Test");
        let want = (0..=MAX_SOURCES)
            .map(|i| spec(&i.to_string(), &format!("S{i}")))
            .collect();
        assert!(s.set(want, |_, _| {}).is_err());
    }

    fn spec(id: &str, name: &str) -> Spec {
        Spec {
            id: id.into(),
            name: name.into(),
            rate: DEFAULT_RATE,
        }
    }

    #[test]
    fn rates_are_checked() {
        assert_eq!(Rate { n: 25, d: 1 }.checked(), Rate { n: 25, d: 1 });
        assert_eq!(
            Rate { n: 60000, d: 1001 }.checked().period(),
            Duration::from_nanos(16_683_333)
        );
        assert_eq!(Rate { n: 0, d: 1 }.checked(), DEFAULT_RATE);
        assert_eq!(Rate { n: 1000, d: 1 }.checked(), DEFAULT_RATE);
        let r: Spec = serde_json::from_str(r#"{"id":"a","name":"A"}"#).unwrap();
        assert_eq!(r.rate, DEFAULT_RATE);
    }

    /// A sender that idles until stopped.
    fn idle(_: String, feed: Feed) {
        while !feed.stopped() {
            std::thread::sleep(Duration::from_millis(2));
        }
    }

    #[test]
    fn sources_follow_the_wanted_list() {
        let s = Senders::new("Test");
        s.set(vec![spec("a", "A"), spec("b", "B")], idle).unwrap();
        assert_eq!(s.names(), ["A", "B"]);
        // Renaming restarts that one; dropping one stops it.
        s.set(vec![spec("b", "B2")], idle).unwrap();
        assert_eq!(s.names(), ["B2"]);
        assert!(s.set_frame("b", 2, 2, vec![0; 16]).is_ok());
        assert!(s.set_frame("gone", 2, 2, vec![0; 16]).is_ok());
        assert!(s.set_frame("b", 2, 2, vec![0; 15]).is_err());
        let st = s.status(Ok(()));
        assert!(st.running && st.available);
        s.stop();
        assert!(!s.status(Err("x".into())).running);
    }
}
