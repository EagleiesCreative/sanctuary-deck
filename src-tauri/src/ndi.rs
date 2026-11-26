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

/// At most this many NDI outputs send at once (each is its own sender thread).
pub const MAX_SOURCES: usize = 8;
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
    /// The output's id in the frontend's outputs list.
    id: String,
    /// The name receivers see.
    name: String,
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

/// Makes the running senders match `want` (output id, source name): stops the ones no longer
/// wanted or renamed, starts the new ones, and leaves the rest sending undisturbed.
pub fn set_sources(want: Vec<(String, String)>) -> Result<(), String> {
    if want.len() > MAX_SOURCES {
        return Err(format!(
            "at most {MAX_SOURCES} NDI outputs can send at once"
        ));
    }
    if want.is_empty() {
        stop();
        return Ok(());
    }
    let api = api()?;
    let gone: Vec<Source> = {
        let mut running = lock(&SOURCES_RUNNING);
        let (keep, gone): (Vec<Source>, Vec<Source>) = std::mem::take(&mut *running)
            .into_iter()
            .partition(|s| want.iter().any(|(id, name)| *id == s.id && *name == s.name));
        *running = keep;
        for (id, name) in &want {
            if running.iter().any(|s| s.id == *id) {
                continue;
            }
            let frame = Arc::new(Mutex::new(None));
            let stop = Arc::new(AtomicBool::new(false));
            let connections = Arc::new(AtomicI32::new(0));
            let (f, st, c, n) = (
                frame.clone(),
                stop.clone(),
                connections.clone(),
                name.clone(),
            );
            let thread = std::thread::Builder::new()
                .name(format!("ndi-{id}"))
                .spawn(move || run(api, &n, f, st, c))
                .map_err(|e| e.to_string())?;
            running.push(Source {
                id: id.clone(),
                name: name.clone(),
                frame,
                stop,
                connections,
                thread,
            });
        }
        gone
    };
    // Joined outside the lock: a sender can take a moment to finish its last frame.
    for s in &gone {
        s.stop.store(true, Ordering::Relaxed);
    }
    for s in gone {
        let _ = s.thread.join();
    }
    Ok(())
}

/// Stops every source; receivers drop them within a few seconds.
pub fn stop() {
    let sources = std::mem::take(&mut *lock(&SOURCES_RUNNING));
    for s in &sources {
        s.stop.store(true, Ordering::Relaxed);
    }
    for s in sources {
        let _ = s.thread.join();
    }
}

/// Hands a new picture to an output's sender. Ignored when that sender isn't running (a frame
/// can still be in flight when the operator switches it off).
pub fn set_frame(source: &str, w: u32, h: u32, rgba: Vec<u8>) -> Result<(), String> {
    check_frame(w, h, rgba.len())?;
    let running = lock(&SOURCES_RUNNING);
    if let Some(s) = running.iter().find(|s| s.id == source) {
        *lock(&s.frame) = Some(Arc::new(Frame { w, h, rgba }));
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

pub fn status() -> Status {
    let api = api();
    let running = lock(&SOURCES_RUNNING);
    let sources: Vec<SourceStatus> = running
        .iter()
        .map(|s| SourceStatus {
            id: s.id.clone(),
            name: s.name.clone(),
            connections: s.connections.load(Ordering::Relaxed),
        })
        .collect();
    Status {
        available: api.is_ok(),
        error: api.err(),
        running: !running.is_empty(),
        connections: sources.iter().map(|s| s.connections).sum(),
        sources,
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
        assert!(check_frame(1920, 1080, 1920 * 1080 * 4).is_ok());
        assert!(check_frame(2, 2, 16).is_ok());
        assert!(check_frame(2, 2, 15).is_err());
        assert!(check_frame(7680, 4320, 7680 * 4320 * 4).is_err());
        assert!(check_frame(0, 2, 0).is_err());
    }

    #[test]
    fn too_many_sources_are_refused() {
        let want = (0..=MAX_SOURCES)
            .map(|i| (i.to_string(), format!("S{i}")))
            .collect();
        assert!(set_sources(want).is_err());
    }
}
