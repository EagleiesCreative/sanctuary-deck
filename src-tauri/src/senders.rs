//! The network outputs' sender threads, shared by the NDI and OMT transports.
//!
//! Each output that is on has its own thread, which sends the latest picture on a steady grid
//! at the output's frame rate (29.97 fps unless chosen), so receivers like vMix, which show one
//! picture per frame, see smooth motion. The one exception is a new picture after a still
//! stretch (a slide change): it goes at once and the grid restarts from it, so a cue doesn't
//! wait for the next frame. Only the thread body differs per
//! transport; starting, stopping and swapping pictures is the same.

use std::sync::atomic::{AtomicBool, AtomicI32, Ordering};
use std::sync::{Arc, Condvar, Mutex, MutexGuard};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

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

/// How long before a picture is due the sender stops sleeping and spins: timer waits can wake
/// a millisecond or two late, which would make the frame spacing uneven.
const SPIN: Duration = Duration::from_millis(2);

/// Frames without a new picture after which the output counts as still, so the next new one
/// (a slide change) goes at once. Video, even 25 fps on a 29.97 output, never gaps this long.
const STILL_FRAMES: u32 = 4;

/// When a sender sends its pictures (see `Feed::next`).
pub struct Pacer {
    period: Duration,
    /// When the next picture is due.
    due: Instant,
    /// When the last new (not repeated) picture went out.
    last_new: Option<Instant>,
}

fn is_new(pic: Option<&Arc<Frame>>, last: Option<&Arc<Frame>>) -> bool {
    match (pic, last) {
        (Some(p), Some(l)) => !Arc::ptr_eq(p, l),
        (Some(_), None) => true,
        (None, _) => false,
    }
}

/// Asks Windows for 1 ms timer resolution while a sender runs; its default (about 15.6 ms)
/// would make the frame times uneven. Timers elsewhere are fine already.
struct FineTimer;

impl FineTimer {
    fn start() -> Self {
        // SAFETY: plain winmm calls, balanced by timeEndPeriod in Drop.
        #[cfg(windows)]
        unsafe {
            timeBeginPeriod(1);
        }
        FineTimer
    }
}

impl Drop for FineTimer {
    fn drop(&mut self) {
        // SAFETY: balances the timeBeginPeriod in start.
        #[cfg(windows)]
        unsafe {
            timeEndPeriod(1);
        }
    }
}

#[cfg(windows)]
#[link(name = "winmm")]
unsafe extern "system" {
    fn timeBeginPeriod(period: u32) -> u32;
    fn timeEndPeriod(period: u32) -> u32;
}

/// The latest picture of one output, and a signal for its sender thread when it changes.
#[derive(Default)]
struct Slot {
    pic: Mutex<Option<Arc<Frame>>>,
    fresh: Condvar,
    stats: Mutex<Stats>,
}

/// How the operator window keeps up, for Preferences: when its recent pictures arrived, and
/// how long it took to draw and read back one (smoothed).
#[derive(Default)]
struct Stats {
    arrivals: std::collections::VecDeque<Instant>,
    draw_ms: f32,
}

/// Pictures that arrived within this long count towards the rate shown.
const STATS_WINDOW: Duration = Duration::from_secs(2);

impl Stats {
    fn arrived(&mut self, now: Instant) {
        self.arrivals.push_back(now);
        self.trim(now);
    }

    fn trim(&mut self, now: Instant) {
        while self
            .arrivals
            .front()
            .is_some_and(|t| now.duration_since(*t) > STATS_WINDOW)
        {
            self.arrivals.pop_front();
        }
    }

    /// New pictures per second over the last two seconds.
    fn rate(&mut self, now: Instant) -> f32 {
        self.trim(now);
        self.arrivals.len() as f32 / STATS_WINDOW.as_secs_f32()
    }
}

/// What a sender thread is given: the picture to send (swapped in by the frontend), a stop flag,
/// and where to report how many receivers are connected.
pub struct Feed {
    /// Pictures per second to send at.
    pub rate: Rate,
    slot: Arc<Slot>,
    stop: Arc<AtomicBool>,
    connections: Arc<AtomicI32>,
}

impl Feed {
    pub fn stopped(&self) -> bool {
        self.stop.load(Ordering::Relaxed)
    }

    /// A pacer for this feed's frame rate, with the first picture due now.
    pub fn pacer(&self) -> Pacer {
        Pacer {
            period: self.rate.period(),
            due: Instant::now(),
            last_new: None,
        }
    }

    /// Waits for the next picture to send, given the one sent last, and returns it with the
    /// moment it is for. Pictures go on a steady grid a frame apart: the latest one at each
    /// slot, repeated while nothing changes. A new picture after a still stretch (none new for
    /// `STILL_FRAMES` frames) goes at once and the grid restarts from it. `None` until the
    /// operator window has sent a picture. A clone of the Arc, so the frontend can swap in a
    /// new one while this one is being sent.
    pub fn next(&self, p: &mut Pacer, last: Option<&Arc<Frame>>) -> (Option<Arc<Frame>>, Instant) {
        let mut pic = lock(&self.slot.pic);
        loop {
            let now = Instant::now();
            if self.stopped() {
                return (pic.clone(), now);
            }
            let still = p
                .last_new
                .is_none_or(|t| now >= t + p.period * STILL_FRAMES);
            if still && is_new(pic.as_ref(), last) {
                p.last_new = Some(now);
                p.due = now + p.period;
                return (pic.clone(), now);
            }
            if now + SPIN >= p.due {
                break;
            }
            pic = self
                .slot
                .fresh
                .wait_timeout(pic, p.due - SPIN - now)
                .unwrap_or_else(|e| e.into_inner())
                .0;
        }
        drop(pic);
        while Instant::now() < p.due {
            std::thread::yield_now();
        }
        let at = p.due;
        let pic = lock(&self.slot.pic).clone();
        if is_new(pic.as_ref(), last) {
            p.last_new = Some(at);
        }
        p.due += p.period;
        // Behind (a slow send, a sleeping computer): start the grid again from now.
        let now = Instant::now();
        if p.due <= now {
            p.due = now + p.period;
        }
        (pic, at)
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
    slot: Arc<Slot>,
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
    /// New pictures per second from the operator window, over the last two seconds.
    pub fps_in: f32,
    /// How long the operator window takes to draw and read back one picture, in ms.
    pub draw_ms: f32,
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
                    slot: Arc::default(),
                    stop: Arc::new(AtomicBool::new(false)),
                    connections: Arc::new(AtomicI32::new(0)),
                };
                let (slot, stop, connections) = (
                    feed.slot.clone(),
                    feed.stop.clone(),
                    feed.connections.clone(),
                );
                let (run, n) = (run.clone(), name.clone());
                let thread = std::thread::Builder::new()
                    .name(format!("{}-{id}", self.label.to_lowercase()))
                    .spawn(move || {
                        let _timer = FineTimer::start();
                        run(n, feed)
                    })
                    .map_err(|e| e.to_string())?;
                running.push(Source {
                    id: id.clone(),
                    name: name.clone(),
                    rate,
                    slot,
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
            *lock(&s.slot.pic) = Some(Arc::new(Frame { w, h, rgba }));
            lock(&s.slot.stats).arrived(Instant::now());
            s.slot.fresh.notify_all();
        }
        Ok(())
    }

    /// Notes how long the operator window took to draw and read back a picture for `source`.
    pub fn note_draw(&self, source: &str, ms: f32) {
        if !ms.is_finite() || ms < 0.0 {
            return;
        }
        let running = lock(&self.running);
        if let Some(s) = running.iter().find(|s| s.id == source) {
            let mut st = lock(&s.slot.stats);
            st.draw_ms = if st.draw_ms == 0.0 {
                ms
            } else {
                st.draw_ms * 0.9 + ms * 0.1
            };
        }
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
            .map(|s| {
                let mut stats = lock(&s.slot.stats);
                SourceStatus {
                    id: s.id.clone(),
                    name: s.name.clone(),
                    connections: s.connections.load(Ordering::Relaxed),
                    fps_in: stats.rate(Instant::now()),
                    draw_ms: stats.draw_ms,
                }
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
        s.slot.fresh.notify_all();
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

    #[test]
    fn pictures_keep_a_steady_grid_but_cues_go_at_once() {
        let slot: Arc<Slot> = Arc::default();
        let feed = Feed {
            rate: Rate { n: 10, d: 1 },
            slot: slot.clone(),
            stop: Arc::default(),
            connections: Arc::default(),
        };
        let pic = |n| {
            Arc::new(Frame {
                w: 1,
                h: 1,
                rgba: vec![n; 4],
            })
        };
        let ms = |d: Duration| d.as_millis();
        let mut p = feed.pacer();
        // Nothing yet: the first slot is now, with nothing in it.
        assert!(feed.next(&mut p, None).0.is_none());
        // The first picture after a still stretch goes at once.
        let a = pic(1);
        *lock(&slot.pic) = Some(a.clone());
        let t0 = Instant::now();
        let (got, at) = feed.next(&mut p, None);
        assert!(Arc::ptr_eq(&got.unwrap(), &a));
        assert!(ms(t0.elapsed()) < 20);
        // Nothing new: the same picture a frame (100 ms) later, on the grid.
        let (got, at1) = feed.next(&mut p, Some(&a));
        assert!(Arc::ptr_eq(&got.unwrap(), &a));
        assert_eq!(at1 - at, Duration::from_millis(100));
        // Moving (a new picture soon after the last new one): it waits for its slot.
        let s2 = slot.clone();
        let b = pic(2);
        let b2 = b.clone();
        let h = std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(30));
            *lock(&s2.pic) = Some(b2);
            s2.fresh.notify_all();
        });
        let (got, at2) = feed.next(&mut p, Some(&a));
        h.join().unwrap();
        assert!(Arc::ptr_eq(&got.unwrap(), &b));
        assert_eq!(at2 - at1, Duration::from_millis(100));
        assert!(Instant::now() >= at2);
        // Still again for a while, then a cue: at once.
        std::thread::sleep(Duration::from_millis(450));
        let c = pic(3);
        *lock(&slot.pic) = Some(c.clone());
        let t = Instant::now();
        let (got, _) = feed.next(&mut p, Some(&b));
        assert!(Arc::ptr_eq(&got.unwrap(), &c));
        assert!(ms(t.elapsed()) < 20);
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
        s.note_draw("b", 12.0);
        let st = s.status(Ok(()));
        assert!(st.running && st.available);
        assert_eq!(st.sources[0].fps_in, 0.5);
        assert_eq!(st.sources[0].draw_ms, 12.0);
        s.stop();
        assert!(!s.status(Err("x".into())).running);
    }
}
