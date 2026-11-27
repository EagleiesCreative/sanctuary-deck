//! Live inputs that every window can show: a screen, a window, or an NDI source on the network.
//!
//! Each source is captured once, here, and served as motion JPEG from a small web server that only
//! listens on this computer (127.0.0.1). The operator, the audience screens and the stage screens
//! all load `http://127.0.0.1:<port>/feed/<id>` in an <img>, so a source is opened once however
//! many screens show it. A capture thread starts when the first viewer connects and stops a few
//! seconds after the last one leaves.
//!
//! Feed ids: `screen:<monitor id>`, `window:<window id>`, `ndi:<source name>`, `web:<key>`.
//!
//! A web page can't be drawn onto a canvas (the NDI and stream outputs draw theirs), so a web
//! input is also offered as a feed: the page opens in a borderless window of its own, kept out of
//! sight, and that window is captured (`web_feed` gives its id; see WebCapture).

use std::collections::HashMap;
use std::sync::{Arc, Mutex, MutexGuard, OnceLock};
use std::time::{Duration, Instant};

use axum::{
    Router,
    body::Body,
    extract::{Path, Query},
    http::{StatusCode, header},
    response::{IntoResponse, Response},
    routing::get,
};
use image::{RgbaImage, codecs::jpeg::JpegEncoder, imageops};
use serde::{Deserialize, Serialize};
use tokio::net::TcpListener;
use tokio::sync::watch;

use crate::ndi;
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};

/// Full pictures are scaled down to at most this wide.
const FULL_W: u32 = 1920;
const FULL_FPS: u32 = 30;
const PREVIEW_FPS: u32 = 5;
const QUALITY: u8 = 80;
/// A capture keeps going this long after its last viewer leaves (a slide change re-opens it).
const LINGER: Duration = Duration::from_secs(4);
/// Gives up when a source has given no picture for this long.
const GIVE_UP: Duration = Duration::from_secs(8);

type Jpeg = Option<Arc<Vec<u8>>>;

struct Feed {
    rx: watch::Receiver<Jpeg>,
}

struct Server {
    port: u16,
}

static SERVER: Mutex<Option<Server>> = Mutex::new(None);
/// Running captures by key (`<id>@<width>`).
static FEEDS: Mutex<Option<HashMap<String, Feed>>> = Mutex::new(None);
/// Why a source couldn't be captured, by id, in words for the person.
static PROBLEMS: Mutex<Option<HashMap<String, String>>> = Mutex::new(None);

/// Opens the windows web feeds are captured from.
static APP: OnceLock<AppHandle> = OnceLock::new();
/// The page each `web:<key>` feed shows.
static WEB_PAGES: Mutex<Option<HashMap<String, String>>> = Mutex::new(None);

/// Called once at start-up, so web feeds can open their windows.
pub fn init(app: &AppHandle) {
    let _ = APP.set(app.clone());
}

/// The feed id for a web page (`web:<key>`), the same every time for the same address.
pub fn web_feed(url: &str) -> Result<String, String> {
    let ok = (url.starts_with("https://") || url.starts_with("http://")) && url.len() <= 4096;
    if !ok {
        return Err("not a web address".into());
    }
    let key = format!("{:016x}", fnv1a(url));
    lock(&WEB_PAGES)
        .get_or_insert_with(HashMap::new)
        .insert(key.clone(), url.to_string());
    Ok(format!("web:{key}"))
}

/// A small stable hash (std's hasher is randomised per run).
fn fnv1a(s: &str) -> u64 {
    s.bytes().fold(0xcbf29ce484222325, |h, b| {
        (h ^ b as u64).wrapping_mul(0x100000001b3)
    })
}

/// The page's own window, kept out of sight, and how to capture it.
///
/// macOS has no picture for a window off every screen, so there the window sits on screen but
/// below the desktop picture (nobody sees it, clicks pass through) and is captured by its window
/// number. Elsewhere it sits off screen and is found like any other window.
struct WebCapture {
    win: tauri::WebviewWindow,
    #[cfg(target_os = "macos")]
    number: u32,
    #[cfg(not(target_os = "macos"))]
    shot: xcap::Window,
}

impl WebCapture {
    /// Logical size of the page; on a Retina screen the capture is twice this.
    const W: f64 = 1280.0;
    const H: f64 = 720.0;

    fn open(key: &str) -> Result<Self, String> {
        let url = lock(&WEB_PAGES)
            .as_ref()
            .and_then(|m| m.get(key).cloned())
            .ok_or("unknown web page")?;
        let app = APP.get().ok_or("the app isn't ready yet")?;
        let label = format!("webfeed-{key}");
        let title = format!("Sanctuary Deck web input {key}");
        let win = match app.get_webview_window(&label) {
            Some(w) => w,
            None => {
                let parsed = url.parse().map_err(|_| "not a web address".to_string())?;
                let (x, y) = if cfg!(target_os = "macos") {
                    (0.0, 0.0)
                } else {
                    (-20000.0, -20000.0)
                };
                WebviewWindowBuilder::new(app, &label, WebviewUrl::External(parsed))
                    .title(&title)
                    .inner_size(Self::W, Self::H)
                    .position(x, y)
                    .decorations(false)
                    .resizable(false)
                    .shadow(false)
                    .skip_taskbar(true)
                    .focused(false)
                    .build()
                    .map_err(|e| format!("the web page couldn't be opened: {e}"))?
            }
        };
        Self::hide(win, &title)
    }

    #[cfg(target_os = "macos")]
    fn hide(win: tauri::WebviewWindow, _title: &str) -> Result<Self, String> {
        use objc2::msg_send;
        use objc2::runtime::{AnyObject, Bool};

        let (tx, rx) = std::sync::mpsc::channel::<Option<u32>>();
        let w = win.clone();
        win.run_on_main_thread(move || {
            let Ok(ns) = w.ns_window() else {
                let _ = tx.send(None);
                return;
            };
            let ns = ns as *mut AnyObject;
            // SAFETY: a live NSWindow, on the main thread.
            let number = unsafe {
                let desktop = CGWindowLevelForKey(K_CG_DESKTOP_WINDOW_LEVEL_KEY) as isize;
                let _: () = msg_send![ns, setLevel: desktop - 1];
                let _: () = msg_send![ns, setIgnoresMouseEvents: Bool::YES];
                // On every Space, left out of Mission Control and window cycling.
                let _: () =
                    msg_send![ns, setCollectionBehavior: (1usize << 0) | (1 << 4) | (1 << 6)];
                let n: isize = msg_send![ns, windowNumber];
                n
            };
            // Covered by the desktop picture, the page would stop drawing: keep it drawing.
            let _ = w.with_webview(|wv| {
                let view = wv.inner() as *mut AnyObject;
                let sel = objc2::sel!(_setWindowOcclusionDetectionEnabled:);
                // SAFETY: the page's WKWebView, on the main thread; the call is skipped where
                // this WebKit doesn't have it.
                unsafe {
                    let ok: Bool = msg_send![view, respondsToSelector: sel];
                    if ok.as_bool() {
                        let _: () = msg_send![view, _setWindowOcclusionDetectionEnabled: Bool::NO];
                    }
                }
            });
            let _ = tx.send(u32::try_from(number).ok().filter(|n| *n > 0));
        })
        .map_err(|e| e.to_string())?;
        match rx.recv_timeout(Duration::from_secs(5)) {
            Ok(Some(number)) => Ok(Self { win, number }),
            _ => {
                let _ = win.destroy();
                Err("The web page's window couldn't be captured.".into())
            }
        }
    }

    #[cfg(not(target_os = "macos"))]
    fn hide(win: tauri::WebviewWindow, title: &str) -> Result<Self, String> {
        // The system lists the new window a moment after it opens.
        let me = std::process::id();
        let until = Instant::now() + Duration::from_secs(5);
        loop {
            let found = xcap::Window::all()
                .map_err(|e| capture_words(&e.to_string()))?
                .into_iter()
                .find(|w| w.pid().ok() == Some(me) && w.title().ok().as_deref() == Some(title));
            if let Some(shot) = found {
                return Ok(Self { win, shot });
            }
            if Instant::now() > until {
                let _ = win.destroy();
                return Err("The web page's window couldn't be captured.".into());
            }
            std::thread::sleep(Duration::from_millis(100));
        }
    }

    #[cfg(target_os = "macos")]
    fn grab(&self) -> Result<RgbaImage, String> {
        window_image(self.number).ok_or_else(|| {
            "The web page can't be captured: allow Sanctuary Deck in System Settings ▸ Privacy & Security ▸ Screen Recording, then reopen the app.".to_string()
        })
    }

    #[cfg(not(target_os = "macos"))]
    fn grab(&self) -> Result<RgbaImage, String> {
        self.shot
            .capture_image()
            .map_err(|e| format!("The web page can't be captured now: {e}"))
    }
}

impl Drop for WebCapture {
    fn drop(&mut self) {
        let _ = self.win.destroy();
    }
}

// The window picture on macOS: CGWindowListCreateImage still captures one window by number
// wherever it sits among the others (xcap only finds windows above the desktop).
#[cfg(target_os = "macos")]
const K_CG_DESKTOP_WINDOW_LEVEL_KEY: i32 = 2;

#[cfg(target_os = "macos")]
#[repr(C)]
#[derive(Clone, Copy)]
struct CgRect {
    x: f64,
    y: f64,
    w: f64,
    h: f64,
}

#[cfg(target_os = "macos")]
#[link(name = "CoreGraphics", kind = "framework")]
unsafe extern "C" {
    fn CGWindowLevelForKey(key: i32) -> i32;
    fn CGWindowListCreateImage(
        rect: CgRect,
        list: u32,
        window: u32,
        opts: u32,
    ) -> *const std::ffi::c_void;
    fn CGImageGetWidth(img: *const std::ffi::c_void) -> usize;
    fn CGImageGetHeight(img: *const std::ffi::c_void) -> usize;
    fn CGImageGetBytesPerRow(img: *const std::ffi::c_void) -> usize;
    fn CGImageGetDataProvider(img: *const std::ffi::c_void) -> *const std::ffi::c_void;
    fn CGDataProviderCopyData(p: *const std::ffi::c_void) -> *const std::ffi::c_void;
    fn CGImageRelease(img: *const std::ffi::c_void);
}

#[cfg(target_os = "macos")]
#[link(name = "CoreFoundation", kind = "framework")]
unsafe extern "C" {
    fn CFDataGetBytePtr(d: *const std::ffi::c_void) -> *const u8;
    fn CFDataGetLength(d: *const std::ffi::c_void) -> isize;
    fn CFRelease(o: *const std::ffi::c_void);
}

/// One window's picture by its number, or None when it can't be taken (no permission, gone).
#[cfg(target_os = "macos")]
fn window_image(number: u32) -> Option<RgbaImage> {
    // CGRectNull: the window's own bounds.
    let null = CgRect {
        x: f64::INFINITY,
        y: f64::INFINITY,
        w: 0.0,
        h: 0.0,
    };
    const INCLUDING_WINDOW: u32 = 1 << 3;
    const BOUNDS_IGNORE_FRAMING: u32 = 1 << 0;
    // SAFETY: CoreGraphics calls on an image this function owns and releases.
    unsafe {
        let img = CGWindowListCreateImage(null, INCLUDING_WINDOW, number, BOUNDS_IGNORE_FRAMING);
        if img.is_null() {
            return None;
        }
        let (w, h, row) = (
            CGImageGetWidth(img),
            CGImageGetHeight(img),
            CGImageGetBytesPerRow(img),
        );
        let data = CGDataProviderCopyData(CGImageGetDataProvider(img));
        let out = if data.is_null() || w == 0 || h == 0 {
            None
        } else {
            let bytes =
                std::slice::from_raw_parts(CFDataGetBytePtr(data), CFDataGetLength(data) as usize);
            // BGRA rows (with padding) to RGBA.
            let mut px = Vec::with_capacity(w * h * 4);
            for r in bytes.chunks_exact(row).take(h) {
                for p in r[..w * 4].as_chunks::<4>().0 {
                    px.extend_from_slice(&[p[2], p[1], p[0], 255]);
                }
            }
            RgbaImage::from_raw(w as u32, h as u32, px)
        };
        if !data.is_null() {
            CFRelease(data);
        }
        CGImageRelease(img);
        out
    }
}

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

fn set_problem(id: &str, why: Option<String>) {
    let mut p = lock(&PROBLEMS);
    let map = p.get_or_insert_with(HashMap::new);
    match why {
        Some(w) => {
            map.insert(id.to_string(), w);
        }
        None => {
            map.remove(id);
        }
    }
}

/// Why the source with this id isn't showing, if it failed.
pub fn problem(id: &str) -> Option<String> {
    lock(&PROBLEMS).as_ref().and_then(|m| m.get(id).cloned())
}

/// The server's address (`http://127.0.0.1:<port>`), starting it the first time.
pub async fn base() -> Result<String, String> {
    if let Some(s) = lock(&SERVER).as_ref() {
        return Ok(format!("http://127.0.0.1:{}", s.port));
    }
    let listener = TcpListener::bind(("127.0.0.1", 0))
        .await
        .map_err(|e| format!("could not start the input server: {e}"))?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();
    let mut s = lock(&SERVER);
    // Two windows may have raced to start it; keep the first and let this listener go.
    if let Some(running) = s.as_ref() {
        return Ok(format!("http://127.0.0.1:{}", running.port));
    }
    let router = Router::new()
        .route("/feed/{id}", get(feed))
        .route("/web", get(web_page));
    tauri::async_runtime::spawn(async move {
        let _ = axum::serve(listener, router).await;
    });
    *s = Some(Server { port });
    Ok(format!("http://127.0.0.1:{port}"))
}

// ---------------------------------------------------------------- listing sources

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScreenInfo {
    pub id: String,
    pub name: String,
    pub width: u32,
    pub height: u32,
    pub primary: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WindowInfo {
    pub id: String,
    pub app: String,
    pub title: String,
    pub width: u32,
    pub height: u32,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Sources {
    pub screens: Vec<ScreenInfo>,
    pub windows: Vec<WindowInfo>,
    pub ndi: Vec<String>,
    /// Why screens or windows couldn't be listed (permission), if so.
    pub capture_problem: Option<String>,
    /// Why NDI sources couldn't be listed (NDI Tools not installed), if so.
    pub ndi_problem: Option<String>,
}

/// Apps whose "windows" are parts of the desktop, not something to show.
const SKIP_APPS: &[&str] = &[
    "Window Server",
    "Dock",
    "Control Center",
    "Control Centre",
    "Notification Center",
    "SystemUIServer",
    "Spotlight",
];

/// What can be shown: `kind` is "screens", "windows", "ndi" or "all".
pub fn list(kind: &str) -> Sources {
    let mut out = Sources {
        screens: vec![],
        windows: vec![],
        ndi: vec![],
        capture_problem: None,
        ndi_problem: None,
    };
    if kind == "screens" || kind == "all" {
        match xcap::Monitor::all() {
            Ok(ms) => {
                for (i, m) in ms.iter().enumerate() {
                    let Ok(id) = m.id() else { continue };
                    let name = m.friendly_name().or_else(|_| m.name()).unwrap_or_default();
                    out.screens.push(ScreenInfo {
                        id: format!("screen:{id}"),
                        name: if name.trim().is_empty() {
                            format!("Screen {}", i + 1)
                        } else {
                            name
                        },
                        width: m.width().unwrap_or(0),
                        height: m.height().unwrap_or(0),
                        primary: m.is_primary().unwrap_or(false),
                    });
                }
            }
            Err(e) => out.capture_problem = Some(capture_words(&e.to_string())),
        }
    }
    if kind == "windows" || kind == "all" {
        let me = std::process::id();
        match xcap::Window::all() {
            Ok(ws) => {
                for w in ws {
                    if w.pid().ok() == Some(me) || w.is_minimized().unwrap_or(false) {
                        continue;
                    }
                    let (width, height) = (w.width().unwrap_or(0), w.height().unwrap_or(0));
                    let app = w.app_name().unwrap_or_default();
                    let title = w.title().unwrap_or_default();
                    if width < 120
                        || height < 80
                        || (app.is_empty() && title.is_empty())
                        || SKIP_APPS.contains(&app.as_str())
                    {
                        continue;
                    }
                    let Ok(id) = w.id() else { continue };
                    out.windows.push(WindowInfo {
                        id: format!("window:{id}"),
                        app,
                        title,
                        width,
                        height,
                    });
                }
            }
            Err(e) => out.capture_problem = Some(capture_words(&e.to_string())),
        }
    }
    if kind == "ndi" || kind == "all" {
        match ndi::find_sources() {
            Ok(names) => out.ndi = names,
            Err(e) => out.ndi_problem = Some(e),
        }
    }
    out
}

fn capture_words(err: &str) -> String {
    if cfg!(target_os = "macos") {
        format!(
            "Screens and windows can't be captured yet. Allow Sanctuary Deck in System Settings ▸ Privacy & Security ▸ Screen Recording, then reopen the app. ({err})"
        )
    } else {
        format!("Screens and windows can't be captured: {err}")
    }
}

// ---------------------------------------------------------------- capturing

/// One source being captured, opened inside its capture thread (screen and window handles
/// aren't shared between threads).
enum Grabber {
    /// A screen recorded as a stream (ScreenCaptureKit / desktop duplication): smooth and cheap.
    Recording(xcap::VideoRecorder, std::sync::mpsc::Receiver<xcap::Frame>),
    /// A screen whose recorder couldn't start: screenshots instead.
    Screen(xcap::Monitor),
    Window(xcap::Window),
    Ndi(ndi::Receiver),
    Web(Box<WebCapture>),
}

impl Grabber {
    fn open(id: &str, preview: bool) -> Result<Self, String> {
        let (kind, rest) = id.split_once(':').ok_or("unknown input")?;
        match kind {
            "screen" => {
                let want: u32 = rest.parse().map_err(|_| "unknown screen")?;
                let m = xcap::Monitor::all()
                    .map_err(|e| capture_words(&e.to_string()))?
                    .into_iter()
                    .find(|m| m.id().ok() == Some(want))
                    .ok_or("That screen isn't connected now.")?;
                match m.video_recorder() {
                    Ok((rec, rx)) if rec.start().is_ok() => Ok(Self::Recording(rec, rx)),
                    _ => Ok(Self::Screen(m)),
                }
            }
            "window" => {
                let want: u32 = rest.parse().map_err(|_| "unknown window")?;
                let w = xcap::Window::all()
                    .map_err(|e| capture_words(&e.to_string()))?
                    .into_iter()
                    .find(|w| w.id().ok() == Some(want))
                    .ok_or("That window has been closed.")?;
                Ok(Self::Window(w))
            }
            "ndi" => Ok(Self::Ndi(ndi::Receiver::connect(rest, preview)?)),
            "web" => Ok(Self::Web(Box::new(WebCapture::open(rest)?))),
            _ => Err("unknown input".into()),
        }
    }

    /// The next picture, or None when none came (yet).
    fn grab(&mut self) -> Result<Option<RgbaImage>, String> {
        match self {
            Self::Recording(_, rx) => {
                let first = match rx.recv_timeout(Duration::from_millis(500)) {
                    Ok(f) => f,
                    Err(std::sync::mpsc::RecvTimeoutError::Timeout) => return Ok(None),
                    Err(_) => return Err("The screen recording stopped.".into()),
                };
                // Only the newest picture matters; skip any that queued up while encoding.
                let newest = rx.try_iter().last().unwrap_or(first);
                Ok(RgbaImage::from_raw(newest.width, newest.height, newest.raw))
            }
            Self::Screen(m) => m
                .capture_image()
                .map(Some)
                .map_err(|e| capture_words(&e.to_string())),
            Self::Window(w) => w.capture_image().map(Some).map_err(|_| {
                "That window can't be captured now (closed or minimised).".to_string()
            }),
            Self::Ndi(r) => Ok(r
                .capture(200)
                .and_then(|(w, h, px)| RgbaImage::from_raw(w, h, px))),
            Self::Web(c) => c.grab().map(Some),
        }
    }
}

impl Drop for Grabber {
    fn drop(&mut self) {
        if let Self::Recording(rec, _) = self {
            let _ = rec.stop();
        }
    }
}

/// Scales a picture down to at most `max_w` wide and encodes it as JPEG.
pub fn encode(img: &RgbaImage, max_w: u32) -> Result<Vec<u8>, String> {
    let small;
    let img = if img.width() > max_w {
        let h = (img.height() as u64 * max_w as u64 / img.width().max(1) as u64).max(1) as u32;
        small = imageops::thumbnail(img, max_w, h);
        &small
    } else {
        img
    };
    // JPEG has no alpha: drop it (a transparent NDI source shows over black).
    let rgb: Vec<u8> = img.pixels().flat_map(|p| [p[0], p[1], p[2]]).collect();
    let mut out = Vec::with_capacity(rgb.len() / 8);
    JpegEncoder::new_with_quality(&mut out, QUALITY)
        .encode(
            &rgb,
            img.width(),
            img.height(),
            image::ExtendedColorType::Rgb8,
        )
        .map_err(|e| e.to_string())?;
    Ok(out)
}

fn run(id: String, key: String, width: u32, fps: u32, tx: watch::Sender<Jpeg>) {
    let mut grabber = match Grabber::open(&id, width < FULL_W) {
        Ok(g) => g,
        Err(e) => {
            set_problem(&id, Some(e));
            lock(&FEEDS).get_or_insert_with(HashMap::new).remove(&key);
            return;
        }
    };
    let tick = Duration::from_millis(1000 / fps.max(1) as u64);
    let mut last_picture = Instant::now();
    let mut idle_since: Option<Instant> = None;
    loop {
        let started = Instant::now();
        // Stop once nobody has watched for a while (FEEDS itself keeps one receiver).
        if tx.receiver_count() <= 1 {
            let since = *idle_since.get_or_insert(started);
            if since.elapsed() > LINGER {
                break;
            }
        } else {
            idle_since = None;
        }
        match grabber.grab() {
            Ok(Some(img)) => match encode(&img, width) {
                Ok(jpeg) => {
                    last_picture = Instant::now();
                    set_problem(&id, None);
                    tx.send_replace(Some(Arc::new(jpeg)));
                }
                Err(e) => eprintln!("[feeds] encode {id}: {e}"),
            },
            // NDI: no picture within the wait; a source that pauses keeps its last picture.
            Ok(None) => {}
            Err(e) => {
                if last_picture.elapsed() > GIVE_UP {
                    set_problem(&id, Some(e));
                    break;
                }
            }
        }
        if let Some(rest) = tick.checked_sub(started.elapsed()) {
            std::thread::sleep(rest);
        }
    }
    if let Some(map) = lock(&FEEDS).as_mut() {
        map.remove(&key);
    }
}

/// A receiver for the feed, starting its capture if it isn't running.
fn subscribe(id: &str, width: u32) -> watch::Receiver<Jpeg> {
    let preview = width < FULL_W;
    let key = format!("{id}@{width}");
    let mut feeds = lock(&FEEDS);
    let map = feeds.get_or_insert_with(HashMap::new);
    if let Some(f) = map.get(&key) {
        return f.rx.clone();
    }
    let (tx, rx) = watch::channel::<Jpeg>(None);
    map.insert(key.clone(), Feed { rx: rx.clone() });
    let fps = if preview { PREVIEW_FPS } else { FULL_FPS };
    let id = id.to_string();
    std::thread::spawn(move || run(id, key, width, fps, tx));
    rx
}

#[derive(Deserialize)]
struct FeedQuery {
    /// Preview width (Inputs window thumbnails); full size when absent.
    w: Option<u32>,
}

const BOUNDARY: &str = "sanctuaryframe";

async fn feed(Path(id): Path<String>, Query(q): Query<FeedQuery>) -> Response {
    if !(id.starts_with("screen:")
        || id.starts_with("window:")
        || id.starts_with("ndi:")
        || id.starts_with("web:"))
    {
        return (StatusCode::NOT_FOUND, "unknown input").into_response();
    }
    let width = q.w.map(|w| w.clamp(80, FULL_W)).unwrap_or(FULL_W);
    let rx = subscribe(&id, width);
    // Each new picture is one part of a multipart/x-mixed-replace response.
    let parts = futures_util::stream::unfold((rx, true), |(mut rx, first)| async move {
        if !first || rx.borrow().is_none() {
            // Ends when the capture stops (its sender is dropped).
            rx.changed().await.ok()?;
        }
        let jpeg = rx.borrow_and_update().clone()?;
        let mut part = format!(
            "--{BOUNDARY}\r\nContent-Type: image/jpeg\r\nContent-Length: {}\r\n\r\n",
            jpeg.len()
        )
        .into_bytes();
        part.extend_from_slice(&jpeg);
        part.extend_from_slice(b"\r\n");
        Some((Ok::<_, std::convert::Infallible>(part), (rx, false)))
    });
    (
        [
            (
                header::CONTENT_TYPE,
                format!("multipart/x-mixed-replace; boundary={BOUNDARY}"),
            ),
            (header::CACHE_CONTROL, "no-store".to_string()),
            // Lets the NDI and stream outputs draw it on a canvas and still read the pixels back.
            (header::ACCESS_CONTROL_ALLOW_ORIGIN, "*".to_string()),
        ],
        Body::from_stream(parts),
    )
        .into_response()
}

#[derive(Deserialize)]
struct WebQuery {
    /// The page to show (a video site's player).
    u: String,
}

/// Escapes text for an HTML attribute.
fn attr(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('"', "&quot;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
}

/// A page that only holds another page full size: a video site's player, shown inside the app.
/// YouTube's player won't play inside a page without a normal web address (the app's own pages
/// have none), so the screens load this page from here, `http://127.0.0.1`, instead.
pub fn web_wrapper(url: &str) -> Option<String> {
    let ok = url.starts_with("https://") || url.starts_with("http://");
    if !ok || url.len() > 2048 {
        return None;
    }
    Some(format!(
        "<!doctype html><html><head><meta charset=\"utf-8\"><meta name=\"referrer\" content=\"strict-origin-when-cross-origin\">\
<style>html,body{{margin:0;height:100%;background:#000;overflow:hidden}}iframe{{position:fixed;inset:0;width:100%;height:100%;border:0}}</style></head>\
<body><iframe src=\"{}\" allow=\"autoplay; encrypted-media; picture-in-picture; fullscreen\" referrerpolicy=\"strict-origin-when-cross-origin\" allowfullscreen></iframe></body></html>",
        attr(url)
    ))
}

async fn web_page(Query(q): Query<WebQuery>) -> Response {
    match web_wrapper(&q.u) {
        Some(html) => (
            [
                (header::CONTENT_TYPE, "text/html; charset=utf-8"),
                (header::CACHE_CONTROL, "no-store"),
            ],
            html,
        )
            .into_response(),
        None => (StatusCode::BAD_REQUEST, "not a web address").into_response(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn encodes_and_scales_down() {
        let img = RgbaImage::from_pixel(400, 200, image::Rgba([200, 30, 30, 255]));
        let jpeg = encode(&img, 100).unwrap();
        assert_eq!(&jpeg[..2], &[0xFF, 0xD8], "a JPEG starts with SOI");
        let back = image::load_from_memory_with_format(&jpeg, image::ImageFormat::Jpeg).unwrap();
        assert_eq!((back.width(), back.height()), (100, 50));
    }

    #[test]
    fn small_pictures_keep_their_size() {
        let img = RgbaImage::from_pixel(64, 36, image::Rgba([0, 0, 0, 255]));
        let back = image::load_from_memory(&encode(&img, FULL_W).unwrap()).unwrap();
        assert_eq!((back.width(), back.height()), (64, 36));
    }

    #[test]
    fn web_wrapper_holds_only_web_pages() {
        let page = web_wrapper("https://www.youtube.com/embed/x?a=1&b=\"2").unwrap();
        assert!(page.contains("src=\"https://www.youtube.com/embed/x?a=1&amp;b=&quot;2\""));
        assert!(web_wrapper("javascript:alert(1)").is_none());
        assert!(web_wrapper("file:///etc/passwd").is_none());
    }

    #[test]
    fn unknown_ids_are_refused() {
        assert!(Grabber::open("disk:1", false).is_err());
        assert!(Grabber::open("nonsense", false).is_err());
    }
}
