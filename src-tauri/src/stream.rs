//! Live stream: one output's picture, plus sound from an audio input, sent to YouTube, Facebook or
//! any RTMP server, encoded by FFmpeg.
//!
//! FFmpeg isn't shipped with Sanctuary Deck; the one on the computer is used (Homebrew, winget, or
//! a path set in Preferences ▸ Streaming). The operator window draws the stream's picture like an
//! NDI output and sends a frame when it changes; a writer thread here hands FFmpeg the latest frame
//! at a steady rate, so the stream keeps its frame rate whether or not anything moves. FFmpeg reads
//! the audio input itself (AVFoundation on macOS, DirectShow on Windows).
//!
//! The stream key is part of the URL: it's never logged, and error messages show the URL masked.

use serde::{Deserialize, Serialize};
use std::io::{BufRead, BufReader, Read, Write};
use std::path::PathBuf;
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StreamArgs {
    /// rtmp:// or rtmps:// address including the stream key.
    pub url: String,
    pub width: u32,
    pub height: u32,
    pub fps: u32,
    pub bitrate_kbps: u32,
    /// The audio input's name, or None for silence (services expect a sound track).
    pub audio_device: Option<String>,
    /// Holds the input's sound back to line it up with a camera that arrives late (Preferences ▸ Audio).
    #[serde(default)]
    pub audio_delay_ms: u32,
    /// The input's gain in dB (Preferences ▸ Audio).
    #[serde(default)]
    pub audio_gain_db: f32,
    /// FFmpeg to use instead of looking for one.
    pub ffmpeg_path: Option<String>,
}

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StreamStatus {
    pub running: bool,
    /// Epoch ms when the stream started.
    pub started_at: Option<u64>,
    /// From FFmpeg's progress line.
    pub fps: Option<f32>,
    pub bitrate_kbps: Option<f32>,
    /// 1.0 = keeping up; below about 0.95 the connection or the computer can't keep up.
    pub speed: Option<f32>,
    /// Why the last stream stopped on its own, or couldn't start.
    pub error: Option<String>,
    /// The FFmpeg that is (or would be) used, for Preferences.
    pub ffmpeg: Option<String>,
}

struct Running {
    child: Child,
    stop: Arc<AtomicBool>,
    writer: Option<JoinHandle<()>>,
    frame: Arc<Mutex<Frame>>,
}

struct Frame {
    width: u32,
    height: u32,
    rgba: Vec<u8>,
}

#[derive(Default)]
struct State {
    running: Option<Running>,
    status: StreamStatus,
}

fn state() -> &'static Mutex<State> {
    static S: OnceLock<Mutex<State>> = OnceLock::new();
    S.get_or_init(|| Mutex::new(State::default()))
}

const MAX_SIZE: (u32, u32) = (3840, 2160);

/// Shows an address without its stream key: rtmp://a.rtmp.youtube.com/live2/•••••
pub fn mask_url(url: &str) -> String {
    match url.rfind('/') {
        Some(i)
            if i + 1 < url.len()
                && url[..i].contains("://")
                && url[..i].matches('/').count() >= 3 =>
        {
            format!("{}/•••••", &url[..i])
        }
        _ => "the server".to_string(),
    }
}

/// Where FFmpeg might be. Apps opened from the Dock don't get the shell's PATH, so the usual
/// install places are tried too.
fn candidates(custom: Option<&str>) -> Vec<PathBuf> {
    let mut out = Vec::new();
    if let Some(c) = custom.map(str::trim).filter(|c| !c.is_empty()) {
        out.push(PathBuf::from(c));
    }
    let exe = if cfg!(windows) {
        "ffmpeg.exe"
    } else {
        "ffmpeg"
    };
    if let Some(path) = std::env::var_os("PATH") {
        out.extend(std::env::split_paths(&path).map(|d| d.join(exe)));
    }
    if cfg!(target_os = "macos") {
        for d in ["/opt/homebrew/bin", "/usr/local/bin", "/opt/local/bin"] {
            out.push(PathBuf::from(d).join(exe));
        }
    }
    if cfg!(windows) {
        if let Some(local) = std::env::var_os("LOCALAPPDATA") {
            out.push(
                PathBuf::from(local)
                    .join("Microsoft")
                    .join("WinGet")
                    .join("Links")
                    .join(exe),
            );
        }
        for d in ["C:\\ffmpeg\\bin", "C:\\Program Files\\ffmpeg\\bin"] {
            out.push(PathBuf::from(d).join(exe));
        }
    }
    out
}

/// The FFmpeg to use, if there is one.
pub fn find_ffmpeg(custom: Option<&str>) -> Option<PathBuf> {
    candidates(custom).into_iter().find(|p| p.is_file())
}

/// Whether this FFmpeg has Apple's hardware H.264 encoder (much lighter than x264 on a Mac).
fn has_videotoolbox(ffmpeg: &PathBuf) -> bool {
    if !cfg!(target_os = "macos") {
        return false;
    }
    Command::new(ffmpeg)
        .args(["-hide_banner", "-encoders"])
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .output()
        .map(|o| String::from_utf8_lossy(&o.stdout).contains("h264_videotoolbox"))
        .unwrap_or(false)
}

/// The FFmpeg arguments for a stream (without the program name). Kept apart to be tested.
pub fn ffmpeg_args(a: &StreamArgs, videotoolbox: bool) -> Vec<String> {
    let s = |v: &str| v.to_string();
    let br = a.bitrate_kbps.clamp(500, 20000);
    let fps = a.fps.clamp(15, 60);
    let mut args = vec![
        s("-hide_banner"),
        s("-loglevel"),
        s("warning"),
        // Progress as key=value lines on stderr, whatever the log level.
        s("-nostats"),
        s("-progress"),
        s("pipe:2"),
        s("-stats_period"),
        s("1"),
        // The picture: raw RGBA frames on stdin at a steady rate.
        s("-f"),
        s("rawvideo"),
        s("-pix_fmt"),
        s("rgba"),
        s("-video_size"),
        format!("{}x{}", a.width, a.height),
        s("-framerate"),
        fps.to_string(),
        s("-thread_queue_size"),
        s("512"),
        s("-i"),
        s("pipe:0"),
    ];
    match a.audio_device.as_deref().filter(|d| !d.is_empty()) {
        Some(dev) if cfg!(target_os = "macos") => args.extend([
            s("-f"),
            s("avfoundation"),
            s("-thread_queue_size"),
            s("1024"),
            s("-i"),
            format!(":{dev}"),
        ]),
        Some(dev) if cfg!(windows) => args.extend([
            s("-f"),
            s("dshow"),
            s("-thread_queue_size"),
            s("1024"),
            s("-i"),
            format!("audio={dev}"),
        ]),
        _ => args.extend([
            s("-f"),
            s("lavfi"),
            s("-i"),
            s("anullsrc=channel_layout=stereo:sample_rate=48000"),
        ]),
    }
    args.extend([s("-map"), s("0:v"), s("-map"), s("1:a")]);
    if let Some(af) = audio_filter(a) {
        args.extend([s("-af"), af]);
    }
    let gop = (fps * 2).to_string();
    if videotoolbox {
        args.extend([
            s("-c:v"),
            s("h264_videotoolbox"),
            s("-realtime"),
            s("1"),
            s("-profile:v"),
            s("high"),
        ]);
    } else {
        args.extend([
            s("-c:v"),
            s("libx264"),
            s("-preset"),
            s("veryfast"),
            s("-tune"),
            s("zerolatency"),
        ]);
    }
    args.extend([
        s("-b:v"),
        format!("{br}k"),
        s("-maxrate"),
        format!("{br}k"),
        s("-bufsize"),
        format!("{}k", br * 2),
        s("-g"),
        gop.clone(),
        s("-keyint_min"),
        gop,
        s("-pix_fmt"),
        s("yuv420p"),
        s("-c:a"),
        s("aac"),
        s("-b:a"),
        s("160k"),
        s("-ar"),
        s("48000"),
        s("-ac"),
        s("2"),
        s("-f"),
        s("flv"),
        a.url.clone(),
    ]);
    args
}

/// The input's delay and gain as an FFmpeg audio filter; None when there's nothing to change.
pub fn audio_filter(a: &StreamArgs) -> Option<String> {
    if a.audio_device.as_deref().is_none_or(str::is_empty) {
        return None;
    }
    let mut f = Vec::new();
    let delay = a.audio_delay_ms.min(crate::audio::MAX_DELAY_MS);
    if delay > 0 {
        f.push(format!("adelay={delay}:all=1"));
    }
    let gain = a.audio_gain_db.clamp(-30.0, 30.0);
    if gain.abs() >= 0.05 {
        f.push(format!("volume={gain:.1}dB"));
    }
    (!f.is_empty()).then(|| f.join(","))
}

/// Reads FFmpeg's `-progress` lines ("fps=30.00", "bitrate=2510.3kbits/s", "speed=1.01x"…) into
/// the status. Returns false for anything else (a warning or an error).
pub fn parse_progress(line: &str, st: &mut StreamStatus) -> bool {
    let Some((key, value)) = line.split_once('=') else {
        return false;
    };
    let (key, value) = (key.trim(), value.trim());
    match key {
        "fps" => st.fps = value.parse().ok(),
        "bitrate" => st.bitrate_kbps = value.trim_end_matches("kbits/s").parse().ok(),
        "speed" => st.speed = value.trim_end_matches('x').parse().ok(),
        "frame" | "total_size" | "out_time_us" | "out_time_ms" | "out_time" | "dup_frames"
        | "drop_frames" | "progress" => {}
        k if k.starts_with("stream_") => {}
        _ => return false,
    }
    true
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

pub fn status(custom_ffmpeg: Option<&str>) -> StreamStatus {
    let mut st = state().lock().map(|s| s.status.clone()).unwrap_or_default();
    st.ffmpeg = find_ffmpeg(custom_ffmpeg).map(|p| p.display().to_string());
    st
}

pub fn start(a: StreamArgs) -> Result<StreamStatus, String> {
    if !(a.url.starts_with("rtmp://") || a.url.starts_with("rtmps://")) {
        return Err("The server address has to start with rtmp:// or rtmps://.".into());
    }
    if a.width < 160
        || a.height < 90
        || a.width > MAX_SIZE.0
        || a.height > MAX_SIZE.1
        || a.width % 2 == 1
        || a.height % 2 == 1
    {
        return Err("That picture size can't be streamed.".into());
    }
    stop();
    let ffmpeg = find_ffmpeg(a.ffmpeg_path.as_deref()).ok_or_else(|| {
        if cfg!(windows) {
            "FFmpeg wasn't found. Install it (winget install ffmpeg) or set its path in Preferences ▸ Streaming.".to_string()
        } else {
            "FFmpeg wasn't found. Install it (brew install ffmpeg) or set its path in Preferences ▸ Streaming.".to_string()
        }
    })?;
    let args = ffmpeg_args(&a, has_videotoolbox(&ffmpeg));
    let mut cmd = Command::new(&ffmpeg);
    cmd.args(&args)
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    let mut child = cmd
        .spawn()
        .map_err(|e| format!("FFmpeg couldn't be started: {e}"))?;
    let stdin = child.stdin.take().ok_or("FFmpeg has no input")?;
    let stderr = child.stderr.take().ok_or("FFmpeg has no output")?;

    // Black with full alpha until the first picture arrives.
    let black = [0u8, 0, 0, 255].repeat((a.width * a.height) as usize);
    let frame = Arc::new(Mutex::new(Frame {
        width: a.width,
        height: a.height,
        rgba: black,
    }));
    let stop_flag = Arc::new(AtomicBool::new(false));
    let writer = spawn_writer(
        stdin,
        frame.clone(),
        stop_flag.clone(),
        a.fps.clamp(15, 60),
        (a.width, a.height),
    );
    spawn_reader(stderr, a.url.clone());

    let mut s = state().lock().map_err(|_| "stream state unavailable")?;
    s.status = StreamStatus {
        running: true,
        started_at: Some(now_ms()),
        ffmpeg: Some(ffmpeg.display().to_string()),
        ..Default::default()
    };
    s.running = Some(Running {
        child,
        stop: stop_flag,
        writer: Some(writer),
        frame,
    });
    Ok(s.status.clone())
}

/// Hands FFmpeg the latest picture every 1/fps seconds.
fn spawn_writer(
    mut stdin: ChildStdin,
    frame: Arc<Mutex<Frame>>,
    stop: Arc<AtomicBool>,
    fps: u32,
    size: (u32, u32),
) -> JoinHandle<()> {
    thread::spawn(move || {
        let period = Duration::from_secs_f64(1.0 / fps as f64);
        let mut next = Instant::now();
        let mut buf = vec![0u8; (size.0 * size.1 * 4) as usize];
        while !stop.load(Ordering::Relaxed) {
            if let Ok(f) = frame.lock()
                && f.rgba.len() == buf.len()
            {
                buf.copy_from_slice(&f.rgba);
            }
            // FFmpeg gone (stopped, or the connection dropped): the reader reports why.
            if stdin.write_all(&buf).is_err() {
                break;
            }
            next += period;
            let now = Instant::now();
            if next > now {
                thread::sleep(next - now);
            } else {
                // Fell behind (a slow computer): don't try to catch up in a burst.
                next = now;
            }
        }
        // Closing stdin lets FFmpeg finish the stream cleanly.
        drop(stdin);
    })
}

/// Reads FFmpeg's progress and warnings; when it ends, records why.
fn spawn_reader(stderr: impl Read + Send + 'static, url: String) {
    thread::spawn(move || {
        let masked = mask_url(&url);
        let mut last_problem: Option<String> = None;
        let mut reader = BufReader::new(stderr);
        let mut chunk = Vec::new();
        loop {
            chunk.clear();
            match reader.read_until(b'\n', &mut chunk) {
                Ok(0) | Err(_) => break,
                Ok(_) => {}
            }
            let text = String::from_utf8_lossy(&chunk);
            for line in text.split('\r').map(str::trim).filter(|l| !l.is_empty()) {
                if let Ok(mut s) = state().lock()
                    && parse_progress(line, &mut s.status)
                {
                    continue;
                }
                last_problem = Some(line.replace(&url, &masked));
            }
        }
        let finished = state().lock().ok().and_then(|mut s| {
            let stopped_by_us = s
                .running
                .as_ref()
                .map(|r| r.stop.load(Ordering::Relaxed))
                .unwrap_or(true);
            if s.status.running && !stopped_by_us {
                s.status.error = Some(match &last_problem {
                    Some(p) => format!("The stream stopped: {p}"),
                    None => format!("The stream to {masked} stopped."),
                });
                s.status.running = false;
                return s.running.take();
            }
            None
        });
        // Dropped on its own (connection lost, wrong key): tidy up outside the lock.
        if let Some(mut r) = finished {
            r.stop.store(true, Ordering::Relaxed);
            if let Some(w) = r.writer.take() {
                let _ = w.join();
            }
            let _ = r.child.wait();
        }
    });
}

/// Replaces the picture being streamed.
pub fn set_frame(width: u32, height: u32, rgba: Vec<u8>) -> Result<(), String> {
    if rgba.len() != (width as usize) * (height as usize) * 4 {
        return Err("picture size doesn't match its data".into());
    }
    let s = state().lock().map_err(|_| "stream state unavailable")?;
    let Some(r) = s.running.as_ref() else {
        return Ok(());
    };
    let mut f = r.frame.lock().map_err(|_| "stream picture unavailable")?;
    // A picture of another size (settings changed mid-stream) is skipped rather than garbling the stream.
    if f.width == width && f.height == height {
        f.rgba = rgba;
    }
    Ok(())
}

/// Ends the stream: FFmpeg gets the end of its input and closes the connection; it's killed if it
/// hasn't finished within a few seconds.
pub fn stop() {
    let taken = state().lock().ok().and_then(|mut s| {
        s.status.running = false;
        s.status.fps = None;
        s.status.bitrate_kbps = None;
        s.status.speed = None;
        s.running.take()
    });
    let Some(mut r) = taken else { return };
    r.stop.store(true, Ordering::Relaxed);
    if let Some(w) = r.writer.take() {
        let _ = w.join();
    }
    let deadline = Instant::now() + Duration::from_secs(5);
    while Instant::now() < deadline {
        if matches!(r.child.try_wait(), Ok(Some(_))) {
            return;
        }
        thread::sleep(Duration::from_millis(100));
    }
    let _ = r.child.kill();
    let _ = r.child.wait();
}

#[cfg(test)]
mod tests {
    use super::*;

    fn args(audio: Option<&str>) -> StreamArgs {
        StreamArgs {
            url: "rtmp://a.rtmp.youtube.com/live2/abcd-efgh".into(),
            width: 1280,
            height: 720,
            fps: 30,
            bitrate_kbps: 4500,
            audio_device: audio.map(str::to_string),
            audio_delay_ms: 0,
            audio_gain_db: 0.0,
            ffmpeg_path: None,
        }
    }

    #[test]
    fn delays_and_lifts_the_input() {
        assert_eq!(audio_filter(&args(Some("Desk"))), None, "nothing to change");
        let mut a = args(Some("Desk"));
        a.audio_delay_ms = 120;
        a.audio_gain_db = 6.0;
        assert_eq!(
            audio_filter(&a).as_deref(),
            Some("adelay=120:all=1,volume=6.0dB")
        );
        assert!(
            ffmpeg_args(&a, false)
                .join(" ")
                .contains("-af adelay=120:all=1,volume=6.0dB")
        );
        // Silence (no input) has nothing to delay.
        let mut silent = args(None);
        silent.audio_delay_ms = 120;
        assert_eq!(audio_filter(&silent), None);
    }

    #[test]
    fn masks_the_stream_key() {
        assert_eq!(
            mask_url("rtmp://a.rtmp.youtube.com/live2/abcd-efgh"),
            "rtmp://a.rtmp.youtube.com/live2/•••••"
        );
        assert_eq!(mask_url("nonsense"), "the server");
    }

    #[test]
    fn builds_ffmpeg_arguments() {
        let a = ffmpeg_args(&args(None), false);
        let joined = a.join(" ");
        assert!(joined.contains("-f rawvideo -pix_fmt rgba -video_size 1280x720 -framerate 30"));
        assert!(
            joined.contains("anullsrc"),
            "silence when no audio input is chosen"
        );
        assert!(joined.contains("-c:v libx264"));
        assert!(joined.contains("-b:v 4500k -maxrate 4500k -bufsize 9000k -g 60"));
        assert_eq!(
            a.last().unwrap(),
            "rtmp://a.rtmp.youtube.com/live2/abcd-efgh"
        );
        let hw = ffmpeg_args(&args(Some("Scarlett 2i2")), true).join(" ");
        assert!(hw.contains("h264_videotoolbox"));
        if cfg!(target_os = "macos") {
            assert!(hw.contains("-f avfoundation -thread_queue_size 1024 -i :Scarlett 2i2"));
        }
    }

    #[test]
    fn reads_progress() {
        let mut st = StreamStatus::default();
        for line in [
            "frame=300",
            "fps=30.00",
            "stream_0_0_q=23.0",
            "bitrate=1258.3kbits/s",
            "speed=1.01x",
            "progress=continue",
        ] {
            assert!(parse_progress(line, &mut st), "{line}");
        }
        assert_eq!(st.fps, Some(30.0));
        assert_eq!(st.bitrate_kbps, Some(1258.3));
        assert_eq!(st.speed, Some(1.01));
        assert!(!parse_progress("Connection refused", &mut st));
    }

    /// Streams to a local FFmpeg acting as the RTMP server for a few seconds.
    /// Needs FFmpeg: `cargo test --lib stream -- --ignored`.
    #[test]
    #[ignore]
    fn streams_to_a_local_server() {
        let ffmpeg = find_ffmpeg(None).expect("FFmpeg installed");
        let out = std::env::temp_dir().join("stagecast-stream-test.flv");
        let _ = std::fs::remove_file(&out);
        let mut server = Command::new(&ffmpeg)
            .args([
                "-hide_banner",
                "-loglevel",
                "error",
                "-y",
                "-listen",
                "1",
                "-i",
                "rtmp://127.0.0.1:19350/live/test",
                "-c",
                "copy",
            ])
            .arg(&out)
            .spawn()
            .expect("server");
        thread::sleep(Duration::from_millis(800));
        let mut a = args(None);
        a.url = "rtmp://127.0.0.1:19350/live/test".into();
        a.width = 640;
        a.height = 360;
        start(a).expect("stream starts");
        // A white picture, then a few seconds of streaming.
        set_frame(640, 360, vec![255; 640 * 360 * 4]).unwrap();
        thread::sleep(Duration::from_secs(4));
        let st = status(None);
        assert!(st.running, "still streaming: {:?}", st.error);
        assert!(st.fps.unwrap_or(0.0) > 20.0, "frame rate {:?}", st.fps);
        stop();
        let _ = server.wait();
        let size = std::fs::metadata(&out).map(|m| m.len()).unwrap_or(0);
        assert!(size > 10_000, "the server received {size} bytes");
    }

    #[test]
    fn refuses_bad_addresses_and_sizes() {
        let mut a = args(None);
        a.url = "http://example.com/x".into();
        assert!(start(a).is_err());
        let mut b = args(None);
        b.width = 1279;
        assert!(start(b).is_err());
    }
}
