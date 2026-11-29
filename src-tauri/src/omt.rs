//! OMT output: outputs sent over Open Media Transport (openmediatransport.org), the open-source
//! alternative to NDI, for OBS, vMix and other OMT receivers.
//!
//! Unlike NDI, OMT is MIT licensed, so its libraries (`libomt` and the `libvmx` codec) ship with
//! Sanctuary Deck: in the app bundle's Frameworks folder on macOS, next to the program on
//! Windows (see scripts/fetch-omt.mjs and the platform tauri.*.conf.json files). They are loaded
//! when an OMT output is first switched on; if they are missing, `status()` says so and the rest
//! of the app is unaffected. Sending shares the NDI outputs' sender threads (senders.rs).

use std::ffi::{CString, c_char, c_int, c_void};
use std::path::{Path, PathBuf};
use std::sync::{Arc, OnceLock};
use std::time::Instant;

use libloading::Library;

use crate::senders::{Feed, Frame, Senders, Spec, Status};

#[cfg(target_os = "macos")]
const LIBS: [&str; 2] = ["libvmx.dylib", "libomt.dylib"];
#[cfg(target_os = "windows")]
const LIBS: [&str; 2] = ["libvmx.dll", "libomt.dll"];
#[cfg(not(any(target_os = "macos", target_os = "windows")))]
const LIBS: [&str; 2] = ["libvmx.so", "libomt.so"];

/// The folder fetch-omt.mjs puts this platform's libraries in, for `tauri dev` and `cargo test`.
#[cfg(target_os = "macos")]
const DEV_DIR: &str = "omt/macos";
#[cfg(not(target_os = "macos"))]
const DEV_DIR: &str = "omt/windows";

/// How often (in frames) the receiver count is refreshed.
const COUNT_EVERY: u32 = 30;

const FRAME_VIDEO: c_int = 2;
const CODEC_BGRA: c_int = 0x4152_4742;
const FLAG_ALPHA: c_int = 2;
const QUALITY_DEFAULT: c_int = 0;
const MAX_STRING: usize = 1024;

/// `OMTMediaFrame` from libomt.h. Zeroed before use, as the header asks.
#[repr(C)]
struct MediaFrame {
    kind: c_int,
    timestamp: i64,
    codec: c_int,
    width: c_int,
    height: c_int,
    stride: c_int,
    flags: c_int,
    frame_rate_n: c_int,
    frame_rate_d: c_int,
    aspect_ratio: f32,
    color_space: c_int,
    sample_rate: c_int,
    channels: c_int,
    samples_per_channel: c_int,
    data: *mut c_void,
    data_length: c_int,
    compressed_data: *mut c_void,
    compressed_length: c_int,
    frame_metadata: *mut c_void,
    frame_metadata_length: c_int,
}

#[cfg(target_pointer_width = "64")]
const _: () = assert!(size_of::<MediaFrame>() == 112);

/// `OMTSenderInfo`: shown by receivers that list where a source comes from.
#[repr(C)]
struct SenderInfo {
    product_name: [c_char; MAX_STRING],
    manufacturer: [c_char; MAX_STRING],
    version: [c_char; MAX_STRING],
    reserved: [[c_char; MAX_STRING]; 3],
}

type SendCreateFn = unsafe extern "C" fn(*const c_char, c_int) -> *mut c_void;
type SendInfoFn = unsafe extern "C" fn(*mut c_void, *const SenderInfo);
type SendFn = unsafe extern "C" fn(*mut c_void, *const MediaFrame) -> c_int;
type SendConnectionsFn = unsafe extern "C" fn(*mut c_void) -> c_int;
type SendDestroyFn = unsafe extern "C" fn(*mut c_void);

/// The libomt functions Sanctuary Deck uses. The libraries stay loaded for the life of the
/// process (this sits in a `OnceLock`), so the copied function pointers stay valid.
struct Api {
    _vmx: Library,
    _omt: Library,
    send_create: SendCreateFn,
    send_setsenderinformation: SendInfoFn,
    send: SendFn,
    send_connections: SendConnectionsFn,
    send_destroy: SendDestroyFn,
}

/// Folders that may hold the libraries: next to the program (Windows), the app bundle's
/// Frameworks folder (macOS), and in debug builds the folder fetch-omt.mjs fills.
fn lib_dirs(exe: Option<&Path>, debug: bool) -> Vec<PathBuf> {
    let mut out = Vec::new();
    if let Some(dir) = exe.and_then(Path::parent) {
        out.push(dir.join("../Frameworks"));
        out.push(dir.to_path_buf());
    }
    if debug {
        out.push(Path::new(env!("CARGO_MANIFEST_DIR")).join(DEV_DIR));
    }
    out
}

impl Api {
    fn load() -> Result<Self, String> {
        let exe = std::env::current_exe().ok();
        let dir = lib_dirs(exe.as_deref(), cfg!(debug_assertions))
            .into_iter()
            .find(|d| LIBS.iter().all(|f| d.join(f).exists()))
            .ok_or("The OMT libraries are missing from this copy of Sanctuary Deck")?;
        // SAFETY: loading the OMT libraries shipped with the app; their load-time initialisers
        // have no preconditions. The codec goes first so libomt finds it already loaded.
        let vmx = unsafe { Library::new(dir.join(LIBS[0])) }.map_err(|e| e.to_string())?;
        // SAFETY: as above.
        let omt = unsafe { Library::new(dir.join(LIBS[1])) }.map_err(|e| e.to_string())?;
        // SAFETY: the symbol names and signatures match libomt.h (v1.0.0.19). The pointers are
        // only used while `omt` is alive, because both live in this struct.
        unsafe {
            Ok(Self {
                send_create: *omt
                    .get::<SendCreateFn>(b"omt_send_create\0")
                    .map_err(|e| e.to_string())?,
                send_setsenderinformation: *omt
                    .get::<SendInfoFn>(b"omt_send_setsenderinformation\0")
                    .map_err(|e| e.to_string())?,
                send: *omt
                    .get::<SendFn>(b"omt_send\0")
                    .map_err(|e| e.to_string())?,
                send_connections: *omt
                    .get::<SendConnectionsFn>(b"omt_send_connections\0")
                    .map_err(|e| e.to_string())?,
                send_destroy: *omt
                    .get::<SendDestroyFn>(b"omt_send_destroy\0")
                    .map_err(|e| e.to_string())?,
                _vmx: vmx,
                _omt: omt,
            })
        }
    }
}

static API: OnceLock<Result<Api, String>> = OnceLock::new();
static SENDERS: Senders = Senders::new("OMT");

fn api() -> Result<&'static Api, String> {
    API.get_or_init(Api::load).as_ref().map_err(Clone::clone)
}

/// Copies `s` into a fixed C string field, cut short to fit with its terminating NUL.
fn c_field(s: &str) -> [c_char; MAX_STRING] {
    let mut out = [0 as c_char; MAX_STRING];
    for (o, b) in out.iter_mut().zip(s.bytes().take(MAX_STRING - 1)) {
        *o = b as c_char;
    }
    out
}

/// RGBA (as the canvas gives it) to BGRA (as OMT takes it), and whether any pixel is see-through.
pub fn to_bgra(rgba: &[u8], out: &mut Vec<u8>) -> bool {
    out.clear();
    out.extend_from_slice(rgba);
    let mut alpha = false;
    for px in out.as_chunks_mut::<4>().0 {
        px.swap(0, 2);
        alpha |= px[3] != 255;
    }
    alpha
}

fn run(api: &'static Api, name: &str, feed: &Feed) {
    let Ok(c_name) = CString::new(name) else {
        return;
    };
    // SAFETY: `c_name` outlives the call; libomt copies the name.
    let inst = unsafe { (api.send_create)(c_name.as_ptr(), QUALITY_DEFAULT) };
    if inst.is_null() {
        eprintln!("[omt] could not create the sender {name:?}");
        return;
    }
    let info = SenderInfo {
        product_name: c_field("Sanctuary Deck"),
        manufacturer: c_field("Eagleies Creative"),
        version: c_field(env!("CARGO_PKG_VERSION")),
        reserved: [[0; MAX_STRING]; 3],
    };
    // SAFETY: `inst` is a live sender; libomt copies the strings.
    unsafe { (api.send_setsenderinformation)(inst, &info) };

    let blank = Arc::new(Frame::blank());
    // The last picture converted to BGRA: a still picture is converted once, not every frame.
    let mut last: Option<Arc<Frame>> = None;
    let mut bgra = Vec::new();
    let mut alpha = false;
    let start = Instant::now();
    let mut pacer = feed.pacer();
    let mut n: u32 = 0;
    while !feed.stopped() {
        let (f, at) = feed.next(&mut pacer, last.as_ref());
        let f = f.unwrap_or_else(|| blank.clone());
        if !last.as_ref().is_some_and(|l| Arc::ptr_eq(l, &f)) {
            alpha = to_bgra(&f.rgba, &mut bgra);
            last = Some(f.clone());
        }
        let video = MediaFrame {
            kind: FRAME_VIDEO,
            // The picture's slot on the grid in 100 ns units, evenly spaced for receivers: with
            // automatic timestamps libomt would hold back a slide change to the next frame.
            timestamp: (at.saturating_duration_since(start).as_nanos() / 100) as i64,
            codec: CODEC_BGRA,
            width: f.w as c_int,
            height: f.h as c_int,
            stride: f.w as c_int * 4,
            flags: if alpha { FLAG_ALPHA } else { 0 },
            frame_rate_n: feed.rate.n,
            frame_rate_d: feed.rate.d,
            aspect_ratio: f.w as f32 / f.h as f32,
            color_space: 0,
            sample_rate: 0,
            channels: 0,
            samples_per_channel: 0,
            data: bgra.as_mut_ptr().cast(),
            data_length: bgra.len() as c_int,
            compressed_data: std::ptr::null_mut(),
            compressed_length: 0,
            frame_metadata: std::ptr::null_mut(),
            frame_metadata_length: 0,
        };
        // SAFETY: `inst` is a live sender; `bgra` holds `data_length` bytes and is not touched
        // until the synchronous call returns.
        unsafe { (api.send)(inst, &video) };
        if n.is_multiple_of(COUNT_EVERY) {
            // SAFETY: `inst` is a live sender.
            feed.set_connections(receivers(unsafe { (api.send_connections)(inst) }));
        }
        n = n.wrapping_add(1);
    }
    // SAFETY: `inst` came from send_create and is not used after this.
    unsafe { (api.send_destroy)(inst) };
}

/// Receivers from libomt's connection count: each receiver opens one connection for video and
/// one for audio.
fn receivers(connections: c_int) -> i32 {
    (connections.max(0) + 1) / 2
}

/// Makes the running OMT senders match `want` (output id, source name).
pub fn set_sources(want: Vec<Spec>) -> Result<(), String> {
    if want.is_empty() {
        stop();
        return Ok(());
    }
    let api = api()?;
    SENDERS.set(want, move |name, feed| run(api, &name, &feed))
}

/// Stops every OMT source.
pub fn stop() {
    SENDERS.stop();
}

/// Hands a new picture to an OMT output's sender.
pub fn set_frame(source: &str, w: u32, h: u32, rgba: Vec<u8>) -> Result<(), String> {
    SENDERS.set_frame(source, w, h, rgba)
}

/// Notes how long the operator window took to draw one picture (shown in Preferences).
pub fn note_draw(source: &str, ms: f32) {
    SENDERS.note_draw(source, ms);
}

pub fn status() -> Status {
    SENDERS.status(api().map(|_| ()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rgba_becomes_bgra() {
        let mut out = Vec::new();
        assert!(!to_bgra(&[1, 2, 3, 255, 4, 5, 6, 255], &mut out));
        assert_eq!(out, [3, 2, 1, 255, 6, 5, 4, 255]);
        assert!(to_bgra(&[1, 2, 3, 0], &mut out));
        assert_eq!(out, [3, 2, 1, 0]);
    }

    #[test]
    fn library_folders() {
        let app = Path::new("Sanctuary Deck.app")
            .join("Contents")
            .join("MacOS");
        let dirs = lib_dirs(Some(&app.join("stagecast")), false);
        assert_eq!(dirs, [app.join("../Frameworks"), app.clone()]);
        assert_eq!(lib_dirs(None, true).len(), 1);
    }

    #[test]
    fn receivers_from_connections() {
        assert_eq!(receivers(0), 0);
        assert_eq!(receivers(1), 1);
        assert_eq!(receivers(2), 1);
        assert_eq!(receivers(4), 2);
        assert_eq!(receivers(-1), 0);
    }

    #[test]
    fn sender_info_fields_fit() {
        let f = c_field(&"x".repeat(5000));
        assert_eq!(f[MAX_STRING - 1], 0);
        assert_eq!(c_field("ab")[..3], [b'a' as c_char, b'b' as c_char, 0]);
    }

    type GetAddressFn = unsafe extern "C" fn(*mut c_void, *mut c_char, c_int) -> c_int;
    type RecvCreateFn = unsafe extern "C" fn(*const c_char, c_int, c_int, c_int) -> *mut c_void;
    type RecvFn = unsafe extern "C" fn(*mut c_void, c_int, c_int) -> *const MediaFrame;
    type RecvDestroyFn = unsafe extern "C" fn(*mut c_void);

    /// Sends a picture through a real OMT output and receives it back with libomt's own receiver.
    /// Needs the libraries (npm run fetch-omt) and a network; run with `cargo test -- --ignored`.
    #[test]
    #[ignore]
    fn a_receiver_sees_the_output() {
        let api = api().expect("OMT libraries");
        let (w, h) = (64u32, 36u32);
        // Opaque red: arrives as BGRA (0, 0, 255, 255).
        let rgba: Vec<u8> = [255, 0, 0, 255].repeat((w * h) as usize);
        let name = format!("Sanctuary Test {}", std::process::id());
        set_sources(vec![Spec {
            id: "t".into(),
            name: name.clone(),
            rate: Default::default(),
        }])
        .unwrap();
        set_frame("t", w, h, rgba).unwrap();
        // SAFETY: test-only calls into libomt.h functions with matching signatures; every
        // pointer passed lives across its call.
        unsafe {
            let lib = &api._omt;
            let recv_create = *lib.get::<RecvCreateFn>(b"omt_receive_create\0").unwrap();
            let recv = *lib.get::<RecvFn>(b"omt_receive\0").unwrap();
            let recv_destroy = *lib.get::<RecvDestroyFn>(b"omt_receive_destroy\0").unwrap();
            let get_address = *lib.get::<GetAddressFn>(b"omt_send_getaddress\0").unwrap();
            // Receivers address a source as "HOSTNAME (name)"; a throwaway sender tells us
            // how OMT spells this computer's name.
            let probe = (api.send_create)(CString::new("probe").unwrap().as_ptr(), 0);
            let mut buf = vec![0 as c_char; 1024];
            get_address(probe, buf.as_mut_ptr(), 1024);
            (api.send_destroy)(probe);
            let probe_addr = std::ffi::CStr::from_ptr(buf.as_ptr())
                .to_string_lossy()
                .into_owned();
            let host = probe_addr.trim_end_matches(" (probe)");
            let addr = CString::new(format!("{host} ({name})")).unwrap();
            let r = recv_create(addr.as_ptr(), FRAME_VIDEO, 2 /* BGRA */, 0);
            assert!(!r.is_null());
            let deadline = Instant::now() + std::time::Duration::from_secs(15);
            let mut got = None;
            while Instant::now() < deadline {
                let f = recv(r, FRAME_VIDEO, 500);
                if !f.is_null() && (*f).width == w as c_int {
                    let px = std::slice::from_raw_parts((*f).data as *const u8, 4);
                    got = Some(((*f).width, (*f).height, px.to_vec()));
                    break;
                }
            }
            let st = status();
            recv_destroy(r);
            stop();
            let (gw, gh, px) = got.expect("a picture within 15 s");
            assert_eq!((gw, gh), (w as c_int, h as c_int));
            // The codec is lossy: close to pure red is enough.
            assert!(px[2] > 200 && px[0] < 60 && px[1] < 60, "pixel {px:?}");
            eprintln!(
                "receiver saw {gw}x{gh}, first pixel {px:?}, status connections {}",
                st.connections
            );
        }
    }
}
