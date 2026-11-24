//! NDI output: two network video sources, "Stagecast Lyrics" and "Stagecast Lower Third",
//! with a transparent background, for vMix and other NDI receivers.
//!
//! Nothing NDI is linked at build time or shipped with Stagecast. The runtime that NDI Tools
//! installs (`libndi`) is loaded when NDI is switched on; without it, `status()` says so and the
//! rest of Stagecast is unaffected. Each source has its own thread that re-sends the latest
//! frame using NDI's video clock, so receivers see a steady 30 fps while the operator window
//! only sends a frame when something changes.

use std::ffi::{CString, OsString, c_char, c_void};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicI32, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, OnceLock};
use std::thread::JoinHandle;

use libloading::Library;
use serde::Serialize;

/// Source id used by the frontend, and the name receivers see.
pub const SOURCES: [(&str, &str); 2] = [
    ("lyrics", "Stagecast Lyrics"),
    ("lower", "Stagecast Lower Third"),
];
const MAX_W: u32 = 3840;
const MAX_H: u32 = 2160;
const BLANK_W: u32 = 1920;
const BLANK_H: u32 = 1080;
/// How often (in frames) the receiver count is refreshed.
const COUNT_EVERY: u32 = 30;
pub const FOURCC_RGBA: u32 = u32::from_le_bytes(*b"RGBA");

#[cfg(target_os = "macos")]
const LIB_FILE: &str = "libndi.dylib";
#[cfg(target_os = "windows")]
const LIB_FILE: &str = "Processing.NDI.Lib.x64.dll";
#[cfg(not(any(target_os = "macos", target_os = "windows")))]
const LIB_FILE: &str = "libndi.so.6";

#[cfg(target_os = "macos")]
const DEFAULT_PATHS: &[&str] = &[
    "/usr/local/lib/libndi.dylib",
    "/Library/NDI SDK for Apple/lib/macOS/libndi.dylib",
];
#[cfg(target_os = "windows")]
const DEFAULT_PATHS: &[&str] =
    &[r"C:\Program Files\NDI\NDI 6 Runtime\v6\Processing.NDI.Lib.x64.dll"];
#[cfg(not(any(target_os = "macos", target_os = "windows")))]
const DEFAULT_PATHS: &[&str] = &["/usr/lib/libndi.so.6", "/usr/local/lib/libndi.so.6"];

/// Where to look for the NDI runtime: the folder the runtime installer names in
/// `NDI_RUNTIME_DIR_V6` first, then the usual install locations.
pub fn runtime_candidates(env: Option<OsString>) -> Vec<PathBuf> {
    let mut out: Vec<PathBuf> = env
        .filter(|d| !d.is_empty())
        .map(|d| PathBuf::from(d).join(LIB_FILE))
        .into_iter()
        .collect();
    out.extend(DEFAULT_PATHS.iter().map(PathBuf::from));
    out
}

#[repr(C)]
struct SendCreate {
    name: *const c_char,
    groups: *const c_char,
    clock_video: bool,
    clock_audio: bool,
}

/// `NDIlib_video_frame_v2_t` from the NDI SDK (Processing.NDI.structs.h).
#[repr(C)]
struct VideoFrameV2 {
    xres: i32,
    yres: i32,
    fourcc: u32,
    frame_rate_n: i32,
    frame_rate_d: i32,
    picture_aspect_ratio: f32,
    frame_format_type: i32,
    timecode: i64,
    p_data: *const u8,
    line_stride_in_bytes: i32,
    p_metadata: *const c_char,
    timestamp: i64,
}

#[cfg(target_pointer_width = "64")]
const _: () = assert!(size_of::<VideoFrameV2>() == 72);

const FRAME_FORMAT_PROGRESSIVE: i32 = 1;
/// Lets NDI fill in the timecode.
const TIMECODE_SYNTHESIZE: i64 = i64::MAX;

type InitFn = unsafe extern "C" fn() -> bool;
type SendCreateFn = unsafe extern "C" fn(*const SendCreate) -> *mut c_void;
type SendVideoFn = unsafe extern "C" fn(*mut c_void, *const VideoFrameV2);
type SendConnectionsFn = unsafe extern "C" fn(*mut c_void, u32) -> i32;
type SendDestroyFn = unsafe extern "C" fn(*mut c_void);

/// The NDI functions Stagecast uses. `_lib` keeps the library loaded for as long as the copied
/// function pointers exist, which is the life of the process (it sits in a `OnceLock`).
struct Api {
    _lib: Library,
    send_create: SendCreateFn,
    send_video_v2: SendVideoFn,
    send_get_no_connections: SendConnectionsFn,
    send_destroy: SendDestroyFn,
}

impl Api {
    fn load() -> Result<Self, String> {
        let candidates = runtime_candidates(std::env::var_os("NDI_RUNTIME_DIR_V6"));
        let lib = candidates
            .iter()
            .filter(|p| p.exists())
            // SAFETY: loading the NDI runtime from NDI Tools; its load-time initialisers have no
            // preconditions.
            .find_map(|p| unsafe { Library::new(p) }.ok())
            .ok_or("NDI Tools not found")?;
        // SAFETY: the symbol names and signatures match the NDI SDK v6 headers
        // (Processing.NDI.Lib.h and Processing.NDI.Send.h). The pointers are only used while
        // `lib` is alive, because both live in this struct.
        unsafe {
            let initialize = *lib
                .get::<InitFn>(b"NDIlib_initialize\0")
                .map_err(|e| e.to_string())?;
            let api = Self {
                send_create: *lib
                    .get::<SendCreateFn>(b"NDIlib_send_create\0")
                    .map_err(|e| e.to_string())?,
                send_video_v2: *lib
                    .get::<SendVideoFn>(b"NDIlib_send_send_video_v2\0")
                    .map_err(|e| e.to_string())?,
                send_get_no_connections: *lib
                    .get::<SendConnectionsFn>(b"NDIlib_send_get_no_connections\0")
                    .map_err(|e| e.to_string())?,
                send_destroy: *lib
                    .get::<SendDestroyFn>(b"NDIlib_send_destroy\0")
                    .map_err(|e| e.to_string())?,
                _lib: lib,
            };
            // NDIlib_initialize only checks the CPU; it may be called more than once.
            if !initialize() {
                return Err("This computer's processor is not supported by NDI".into());
            }
            Ok(api)
        }
    }
}

struct Frame {
    w: u32,
    h: u32,
    rgba: Vec<u8>,
}

struct Source {
    id: &'static str,
    frame: Arc<Mutex<Option<Arc<Frame>>>>,
    stop: Arc<AtomicBool>,
    connections: Arc<AtomicI32>,
    thread: JoinHandle<()>,
}

static API: OnceLock<Result<Api, String>> = OnceLock::new();
static SOURCES_RUNNING: Mutex<Vec<Source>> = Mutex::new(Vec::new());

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

fn api() -> Result<&'static Api, String> {
    API.get_or_init(Api::load).as_ref().map_err(Clone::clone)
}

/// Checks a frame from the frontend: a known source, a sane size and exactly `w*h*4` bytes.
pub fn check_frame(source: &str, w: u32, h: u32, len: usize) -> Result<(), String> {
    if !SOURCES.iter().any(|(id, _)| *id == source) {
        return Err(format!("unknown NDI source: {source}"));
    }
    if w == 0 || h == 0 || w > MAX_W || h > MAX_H {
        return Err(format!("bad frame size {w}x{h}"));
    }
    let want = w as usize * h as usize * 4;
    if len != want {
        return Err(format!("expected {want} bytes for {w}x{h}, got {len}"));
    }
    Ok(())
}

fn run(
    api: &'static Api,
    name: &str,
    frame: Arc<Mutex<Option<Arc<Frame>>>>,
    stop: Arc<AtomicBool>,
    connections: Arc<AtomicI32>,
) {
    let Ok(name) = CString::new(name) else {
        return;
    };
    let desc = SendCreate {
        name: name.as_ptr(),
        groups: std::ptr::null(),
        clock_video: true,
        clock_audio: false,
    };
    // SAFETY: `desc` and `name` outlive the call; NDI copies the name.
    let inst = unsafe { (api.send_create)(&desc) };
    if inst.is_null() {
        eprintln!("[ndi] could not create the sender {name:?}");
        return;
    }
    let blank = Arc::new(Frame {
        w: BLANK_W,
        h: BLANK_H,
        rgba: vec![0; BLANK_W as usize * BLANK_H as usize * 4],
    });
    let mut n: u32 = 0;
    while !stop.load(Ordering::Relaxed) {
        // Clone the Arc so the frontend can swap in a new frame while this one is being sent.
        let f = lock(&frame).clone().unwrap_or_else(|| blank.clone());
        let video = VideoFrameV2 {
            xres: f.w as i32,
            yres: f.h as i32,
            fourcc: FOURCC_RGBA,
            frame_rate_n: 30,
            frame_rate_d: 1,
            picture_aspect_ratio: 0.0,
            frame_format_type: FRAME_FORMAT_PROGRESSIVE,
            timecode: TIMECODE_SYNTHESIZE,
            p_data: f.rgba.as_ptr(),
            line_stride_in_bytes: f.w as i32 * 4,
            p_metadata: std::ptr::null(),
            timestamp: 0,
        };
        // SAFETY: `inst` is a live sender; `f` keeps the pixel buffer alive and unchanged until
        // the synchronous call returns. With clock_video the call blocks to pace 30 fps.
        unsafe { (api.send_video_v2)(inst, &video) };
        if n.is_multiple_of(COUNT_EVERY) {
            // SAFETY: `inst` is a live sender; a zero timeout returns immediately.
            let c = unsafe { (api.send_get_no_connections)(inst, 0) };
            connections.store(c.max(0), Ordering::Relaxed);
        }
        n = n.wrapping_add(1);
    }
    // SAFETY: `inst` came from send_create and is not used after this.
    unsafe { (api.send_destroy)(inst) };
}

/// Starts both sources. Does nothing if they are already running.
pub fn start() -> Result<(), String> {
    let api = api()?;
    let mut running = lock(&SOURCES_RUNNING);
    if !running.is_empty() {
        return Ok(());
    }
    for (id, name) in SOURCES {
        let frame = Arc::new(Mutex::new(None));
        let stop = Arc::new(AtomicBool::new(false));
        let connections = Arc::new(AtomicI32::new(0));
        let (f, s, c) = (frame.clone(), stop.clone(), connections.clone());
        let thread = std::thread::Builder::new()
            .name(format!("ndi-{id}"))
            .spawn(move || run(api, name, f, s, c))
            .map_err(|e| e.to_string())?;
        running.push(Source {
            id,
            frame,
            stop,
            connections,
            thread,
        });
    }
    Ok(())
}

/// Stops both sources; receivers drop them within a few seconds.
pub fn stop() {
    let sources = std::mem::take(&mut *lock(&SOURCES_RUNNING));
    for s in &sources {
        s.stop.store(true, Ordering::Relaxed);
    }
    for s in sources {
        let _ = s.thread.join();
    }
}

/// Hands a new picture to a source. Ignored while NDI is off (a frame can still be in flight
/// when the operator switches it off).
pub fn set_frame(source: &str, w: u32, h: u32, rgba: Vec<u8>) -> Result<(), String> {
    check_frame(source, w, h, rgba.len())?;
    let running = lock(&SOURCES_RUNNING);
    if let Some(s) = running.iter().find(|s| s.id == source) {
        *lock(&s.frame) = Some(Arc::new(Frame { w, h, rgba }));
    }
    Ok(())
}

#[derive(Serialize)]
pub struct Status {
    pub available: bool,
    pub error: Option<String>,
    pub running: bool,
    /// Receivers connected, summed over both sources.
    pub connections: i32,
}

pub fn status() -> Status {
    let api = api();
    let running = lock(&SOURCES_RUNNING);
    Status {
        available: api.is_ok(),
        error: api.err(),
        running: !running.is_empty(),
        connections: running
            .iter()
            .map(|s| s.connections.load(Ordering::Relaxed))
            .sum(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fourcc_is_rgba() {
        assert_eq!(FOURCC_RGBA, 0x4142_4752);
    }

    #[test]
    fn runtime_env_folder_comes_first() {
        let c = runtime_candidates(Some(OsString::from("/opt/ndi")));
        assert_eq!(c[0], PathBuf::from("/opt/ndi").join(LIB_FILE));
        assert_eq!(c.len(), DEFAULT_PATHS.len() + 1);
    }

    #[test]
    fn runtime_defaults_without_env() {
        assert_eq!(runtime_candidates(None).len(), DEFAULT_PATHS.len());
        assert_eq!(
            runtime_candidates(Some(OsString::new())).len(),
            DEFAULT_PATHS.len()
        );
    }

    #[test]
    fn frame_checks() {
        assert!(check_frame("lyrics", 1920, 1080, 1920 * 1080 * 4).is_ok());
        assert!(check_frame("lower", 2, 2, 16).is_ok());
        assert!(check_frame("lyrics", 2, 2, 15).is_err());
        assert!(check_frame("lyrics", 7680, 4320, 7680 * 4320 * 4).is_err());
        assert!(check_frame("lyrics", 0, 2, 0).is_err());
        assert!(check_frame("stage", 2, 2, 16).is_err());
    }
}
