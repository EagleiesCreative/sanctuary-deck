//! Spoken Scripture: listens to an audio input (the sound desk's feed or a microphone) and turns
//! speech into text on this computer with whisper.cpp, so the operator window can spot Bible
//! references as the pastor says them. Nothing is recorded or sent anywhere: the last few seconds
//! of sound live in memory only, and each transcribed stretch goes to the operator window as a
//! `speech-text` event.
//!
//! Whisper isn't a streaming model, so every few seconds the last 10 seconds are transcribed again.
//! The windows overlap, which keeps a reference said across a boundary whole (found in the spike).
//! Quiet stretches are skipped: on silence and music Whisper makes up words ("Terima kasih.").

use std::collections::VecDeque;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

use rodio::cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use rodio::cpal::{self, SampleFormat};
use serde::Serialize;
use tauri::{AppHandle, Emitter};
use whisper_rs::{FullParams, SamplingStrategy, WhisperContext, WhisperContextParameters};

/// Seconds of sound transcribed each time.
const WINDOW_S: f32 = 10.0;
/// Seconds between transcriptions; grows when the computer can't keep up.
const STEP_S: f32 = 3.0;
const MAX_STEP_S: f32 = 6.0;
/// Sound kept in memory (seconds).
const KEEP_S: f32 = 20.0;
const RATE: usize = 16_000;
/// A 20 ms frame counts as sound when it's this many times louder than the window's background
/// noise, and at least `MIN_LOUD` (about -52 dBFS). Relative, so a quiet room microphone works
/// as well as a hot desk feed, while steady hum or hiss never counts.
const OVER_NOISE: f32 = 3.0;
const MIN_LOUD: f32 = 0.0025;
/// Quiet sound is raised to this peak before Whisper hears it, by at most `MAX_GAIN`.
const TARGET_PEAK: f32 = 0.5;
const MAX_GAIN: f32 = 20.0;
/// A window needs this share of loud frames to be worth transcribing.
const MIN_LOUD_SHARE: f32 = 0.15;

pub struct Args {
    /// Input device name; none = the system default.
    pub device: Option<String>,
    pub model: PathBuf,
    /// "id" or "en".
    pub lang: String,
    /// Words to bias recognition (the Bible's book names, "pasal", "ayat").
    pub hint: String,
}

#[derive(Serialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub running: bool,
    pub device: String,
    /// True while transcribing takes longer than the pace (suggestions come late).
    pub behind: bool,
    pub error: Option<String>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct Heard {
    text: String,
    /// When the window ended (ms since 1970), to order and merge suggestions.
    at: u64,
}

struct Running {
    stop: Arc<AtomicBool>,
    threads: Vec<JoinHandle<()>>,
}

struct Shared {
    status: Mutex<Status>,
    /// Mono samples at the device's own rate, newest last.
    sound: Mutex<VecDeque<f32>>,
    rate: Mutex<u32>,
}

static RUNNING: Mutex<Option<Running>> = Mutex::new(None);
static SHARED: std::sync::OnceLock<Arc<Shared>> = std::sync::OnceLock::new();
/// The loaded model, kept between starts (loading it again takes seconds).
static MODEL: Mutex<Option<(PathBuf, Arc<WhisperContext>)>> = Mutex::new(None);

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

fn shared() -> Arc<Shared> {
    SHARED
        .get_or_init(|| {
            Arc::new(Shared {
                status: Mutex::new(Status::default()),
                sound: Mutex::new(VecDeque::new()),
                rate: Mutex::new(48_000),
            })
        })
        .clone()
}

pub fn status() -> Status {
    lock(&shared().status).clone()
}

fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn model(path: &PathBuf) -> Result<Arc<WhisperContext>, String> {
    let mut cur = lock(&MODEL);
    if let Some((_, ctx)) = cur.as_ref().filter(|(p, _)| p == path) {
        return Ok(ctx.clone());
    }
    let p = path
        .to_str()
        .ok_or("the model's folder name can't be read")?;
    let ctx = WhisperContext::new_with_params(p, WhisperContextParameters::default())
        .map_err(|e| format!("The speech model couldn't be loaded ({e}). Remove it and download it again in Preferences ▸ Audio."))?;
    let ctx = Arc::new(ctx);
    *cur = Some((path.clone(), ctx.clone()));
    Ok(ctx)
}

/// Starts listening (stopping any earlier session first).
pub fn start(app: AppHandle, args: Args) -> Result<Status, String> {
    stop();
    let ctx = model(&args.model)?;
    let sh = shared();
    lock(&sh.sound).clear();
    *lock(&sh.status) = Status {
        running: true,
        ..Status::default()
    };
    let stop_flag = Arc::new(AtomicBool::new(false));

    // The capture thread owns the input stream (it can't move between threads on every system).
    let (ready_tx, ready_rx) = std::sync::mpsc::channel::<Result<String, String>>();
    let capture = {
        let sh = sh.clone();
        let stop = stop_flag.clone();
        let app = app.clone();
        let device = args.device.clone();
        std::thread::spawn(move || capture_loop(app, sh, stop, device, ready_tx))
    };
    let device = match ready_rx.recv_timeout(Duration::from_secs(8)) {
        Ok(Ok(name)) => name,
        Ok(Err(e)) => {
            stop_flag.store(true, Ordering::Relaxed);
            let _ = capture.join();
            lock(&sh.status).running = false;
            return Err(e);
        }
        Err(_) => {
            stop_flag.store(true, Ordering::Relaxed);
            lock(&sh.status).running = false;
            return Err("The audio input didn't start. If macOS asked about the microphone, allow it, then try again.".into());
        }
    };
    lock(&sh.status).device = device;

    let worker = {
        let sh = sh.clone();
        let stop = stop_flag.clone();
        std::thread::spawn(move || transcribe_loop(app, sh, stop, ctx, args.lang, args.hint))
    };
    *lock(&RUNNING) = Some(Running {
        stop: stop_flag,
        threads: vec![capture, worker],
    });
    Ok(status())
}

pub fn stop() {
    let running = lock(&RUNNING).take();
    if let Some(r) = running {
        r.stop.store(true, Ordering::Relaxed);
        for t in r.threads {
            let _ = t.join();
        }
    }
    let sh = shared();
    lock(&sh.sound).clear();
    let mut st = lock(&sh.status);
    st.running = false;
    st.behind = false;
}

fn find_device(name: Option<&str>) -> Result<cpal::Device, String> {
    let host = cpal::default_host();
    if let Some(want) = name.filter(|n| !n.is_empty()) {
        let found = host.input_devices().map_err(|e| e.to_string())?.find(|d| {
            d.description()
                .ok()
                .map(|x| x.name().to_string())
                .as_deref()
                == Some(want)
        });
        if let Some(d) = found {
            return Ok(d);
        }
        return Err(format!(
            "The audio input “{want}” isn't connected. Plug it in, or choose another in Preferences ▸ Audio."
        ));
    }
    host.default_input_device()
        .ok_or_else(|| "No audio input found. Connect the sound desk's feed (a USB audio interface) or a microphone.".to_string())
}

fn capture_loop(
    app: AppHandle,
    sh: Arc<Shared>,
    stop: Arc<AtomicBool>,
    device: Option<String>,
    ready: std::sync::mpsc::Sender<Result<String, String>>,
) {
    let dev = match find_device(device.as_deref()) {
        Ok(d) => d,
        Err(e) => {
            let _ = ready.send(Err(e));
            return;
        }
    };
    let name = dev
        .description()
        .ok()
        .map(|x| x.name().to_string())
        .unwrap_or_else(|| "Audio input".into());
    let cfg = match dev.default_input_config() {
        Ok(c) => c,
        Err(e) => {
            let _ = ready.send(Err(format!("The audio input can't be used ({e}).")));
            return;
        }
    };
    let rate = cfg.sample_rate();
    let channels = cfg.channels().max(1) as usize;
    *lock(&sh.rate) = rate;
    let keep = (KEEP_S * rate as f32) as usize;
    let failed = Arc::new(Mutex::new(None::<String>));

    // Each callback mixes to mono and appends; old sound falls off the front.
    let push = {
        let sh = sh.clone();
        move |mono: &mut dyn Iterator<Item = f32>| {
            let mut buf = lock(&sh.sound);
            buf.extend(mono);
            let extra = buf.len().saturating_sub(keep);
            buf.drain(..extra);
        }
    };
    let err_cb = {
        let failed = failed.clone();
        move |e: cpal::StreamError| *lock(&failed) = Some(e.to_string())
    };
    let config: cpal::StreamConfig = cfg.clone().into();
    let stream =
        match cfg.sample_format() {
            SampleFormat::F32 => dev.build_input_stream::<f32, _, _>(
                &config,
                move |d, _| {
                    push(
                        &mut d
                            .chunks(channels)
                            .map(|c| c.iter().sum::<f32>() / channels as f32),
                    )
                },
                err_cb,
                None,
            ),
            SampleFormat::I16 => dev.build_input_stream::<i16, _, _>(
                &config,
                move |d, _| {
                    push(&mut d.chunks(channels).map(|c| {
                        c.iter().map(|&s| s as f32 / 32768.0).sum::<f32>() / channels as f32
                    }))
                },
                err_cb,
                None,
            ),
            SampleFormat::I32 => dev.build_input_stream::<i32, _, _>(
                &config,
                move |d, _| {
                    push(&mut d.chunks(channels).map(|c| {
                        c.iter().map(|&s| s as f32 / 2_147_483_648.0).sum::<f32>() / channels as f32
                    }))
                },
                err_cb,
                None,
            ),
            other => {
                let _ = ready.send(Err(format!(
                    "The audio input's format ({other}) isn't supported."
                )));
                return;
            }
        };
    let stream = match stream.and_then(|s| {
        s.play()
            .map(|_| s)
            .map_err(|e| cpal::BuildStreamError::BackendSpecific {
                err: cpal::BackendSpecificError {
                    description: e.to_string(),
                },
            })
    }) {
        Ok(s) => s,
        Err(e) => {
            let _ = ready.send(Err(format!("The audio input couldn't be opened ({e}). If macOS asked about the microphone, allow Sanctuary Deck in System Settings ▸ Privacy & Security ▸ Microphone.")));
            return;
        }
    };
    let _ = ready.send(Ok(name));

    // The level meter, ~10 times a second, until stopped or the device goes away.
    let tenth = (rate / 10) as usize;
    while !stop.load(Ordering::Relaxed) {
        std::thread::sleep(Duration::from_millis(100));
        if let Some(e) = lock(&failed).take() {
            let msg = format!(
                "The audio input stopped ({e}). Check it's still connected, then switch listening on again."
            );
            lock(&sh.status).error = Some(msg.clone());
            let _ = app.emit("listen-error", msg);
            stop.store(true, Ordering::Relaxed);
            break;
        }
        let level = {
            let buf = lock(&sh.sound);
            let n = buf.len().min(tenth);
            if n == 0 {
                0.0
            } else {
                (buf.iter().rev().take(n).map(|s| s * s).sum::<f32>() / n as f32).sqrt()
            }
        };
        let _ = app.emit("listen-level", level);
    }
    drop(stream);
    lock(&sh.status).running = false;
}

/// Linear resampling to 16 kHz (speech doesn't need better).
pub fn resample(input: &[f32], from: u32) -> Vec<f32> {
    if from as usize == RATE || input.is_empty() {
        return input.to_vec();
    }
    let ratio = from as f64 / RATE as f64;
    let n = (input.len() as f64 / ratio) as usize;
    (0..n)
        .map(|i| {
            let x = i as f64 * ratio;
            let a = x.floor() as usize;
            let t = (x - a as f64) as f32;
            let s0 = input[a.min(input.len() - 1)];
            let s1 = input[(a + 1).min(input.len() - 1)];
            s0 + (s1 - s0) * t
        })
        .collect()
}

fn frame_levels(samples: &[f32]) -> Vec<f32> {
    samples
        .chunks(RATE / 50)
        .map(|f| (f.iter().map(|s| s * s).sum::<f32>() / f.len() as f32).sqrt())
        .collect()
}

/// Whether a window has enough sound in it to be worth transcribing: enough frames clearly louder
/// than its background noise (the level of its quietest fifth).
pub fn has_speech(samples: &[f32]) -> bool {
    let mut levels = frame_levels(samples);
    if levels.is_empty() {
        return false;
    }
    let loud_at = |noise: f32| (noise * OVER_NOISE).max(MIN_LOUD);
    let count = |levels: &[f32], at: f32| levels.iter().filter(|&&l| l > at).count();
    levels.sort_by(f32::total_cmp);
    let noise = levels[levels.len() / 5];
    count(&levels, loud_at(noise)) as f32 / levels.len() as f32 >= MIN_LOUD_SHARE
}

/// Raises quiet sound (a room microphone) so Whisper hears it at a normal level.
pub fn normalize(samples: &mut [f32]) {
    let peak = samples.iter().fold(0f32, |m, s| m.max(s.abs()));
    if peak > 0.0 && peak < TARGET_PEAK {
        let gain = (TARGET_PEAK / peak).min(MAX_GAIN);
        samples.iter_mut().for_each(|s| *s *= gain);
    }
}

/// Drops what Whisper writes for music and noise ("[Music]", "(Selamat Selamat)", "*tepuk tangan*")
/// and its usual inventions on near-silence.
pub fn clean(text: &str) -> String {
    let mut out = String::new();
    let mut depth = 0i32;
    for c in text.chars() {
        match c {
            '[' | '(' => depth += 1,
            ']' | ')' => depth = (depth - 1).max(0),
            '*' | '♪' => {}
            _ if depth == 0 => out.push(c),
            _ => {}
        }
    }
    let t = out.split_whitespace().collect::<Vec<_>>().join(" ");
    let lower = t.to_lowercase();
    let lower = lower.trim_matches(|c: char| !c.is_alphanumeric());
    const INVENTED: &[&str] = &[
        "terima kasih",
        "selamat tinggal",
        "sampai jumpa",
        "thank you",
        "thanks for watching",
        "music",
        "musik",
    ];
    if INVENTED.contains(&lower) {
        return String::new();
    }
    t
}

fn transcribe_loop(
    app: AppHandle,
    sh: Arc<Shared>,
    stop: Arc<AtomicBool>,
    ctx: Arc<WhisperContext>,
    lang: String,
    hint: String,
) {
    let mut state = match ctx.create_state() {
        Ok(s) => s,
        Err(e) => {
            let msg = format!("Listening couldn't start ({e}).");
            lock(&sh.status).error = Some(msg.clone());
            let _ = app.emit("listen-error", msg);
            return;
        }
    };
    let threads = worker_threads(
        std::thread::available_parallelism()
            .map(|n| n.get())
            .unwrap_or(4),
    );
    let mut step = STEP_S;
    let mut next = Instant::now() + Duration::from_secs_f32(step);
    while !stop.load(Ordering::Relaxed) {
        if Instant::now() < next {
            std::thread::sleep(Duration::from_millis(50));
            continue;
        }
        let rate = *lock(&sh.rate);
        let window: Vec<f32> = {
            let buf = lock(&sh.sound);
            let n = (WINDOW_S * rate as f32) as usize;
            buf.iter()
                .skip(buf.len().saturating_sub(n))
                .copied()
                .collect()
        };
        let mut audio = resample(&window, rate);
        let started = Instant::now();
        if audio.len() >= RATE && has_speech(&audio) {
            normalize(&mut audio);
            let mut p = FullParams::new(SamplingStrategy::Greedy { best_of: 1 });
            p.set_language(Some(&lang));
            p.set_initial_prompt(&hint);
            p.set_n_threads(threads);
            if !cfg!(target_os = "macos") {
                // Without a graphics chip (Windows), encoding whisper's full 30-second frame for 10
                // seconds of sound is most of the work; encode only what's there.
                p.set_audio_ctx(audio_ctx(audio.len()));
            }
            p.set_no_context(true);
            p.set_print_progress(false);
            p.set_print_realtime(false);
            p.set_print_special(false);
            p.set_print_timestamps(false);
            if state.full(p, &audio).is_ok() {
                let text: String = state
                    .as_iter()
                    .map(|s| s.to_str_lossy().map(|c| c.into_owned()).unwrap_or_default())
                    .collect();
                let text = clean(&text);
                if !text.is_empty() {
                    let _ = app.emit("speech-text", Heard { text, at: now_ms() });
                }
            }
        }
        // Keep pace: when a window takes most of the step, step further apart (and say so).
        let took = started.elapsed().as_secs_f32();
        let behind = took > step * 0.9;
        if behind {
            step = (step * 1.5).min(MAX_STEP_S);
        } else if took < step * 0.4 {
            step = (step * 0.9).max(STEP_S);
        }
        if lock(&sh.status).behind != (behind && step >= MAX_STEP_S) {
            lock(&sh.status).behind = behind && step >= MAX_STEP_S;
            let _ = app.emit("listen-status", status());
        }
        next = Instant::now() + Duration::from_secs_f32((step - took).max(0.2));
    }
}

/// Threads for whisper. On the Mac the graphics chip does the heavy work, so a few are plenty; on
/// Windows the processor does it all, so use most cores and leave one for the show.
fn worker_threads(cores: usize) -> i32 {
    let n = if cfg!(target_os = "macos") {
        cores.saturating_sub(2).clamp(1, 4)
    } else {
        cores.saturating_sub(1).clamp(1, 8)
    };
    n as i32
}

/// Whisper's encoder frame for `samples` of 16 kHz sound: 50 frames a second (1500 = 30 s), with a
/// little headroom so the last words aren't cut.
fn audio_ctx(samples: usize) -> i32 {
    let secs = samples as f32 / RATE as f32;
    ((secs * 50.0).ceil() as i32 + 64).min(1500)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn encodes_only_the_sound_there_is() {
        assert_eq!(audio_ctx(10 * RATE), 564);
        assert_eq!(audio_ctx(60 * RATE), 1500);
    }

    #[test]
    fn leaves_a_core_free() {
        assert!(worker_threads(1) >= 1);
        assert!(worker_threads(64) <= 8);
    }

    #[test]
    fn resamples_to_16k() {
        let one_second = vec![0.5f32; 48_000];
        let out = resample(&one_second, 48_000);
        assert_eq!(out.len(), 16_000);
        assert!(out.iter().all(|&s| (s - 0.5).abs() < 1e-6));
        assert_eq!(resample(&[0.1, 0.2], 16_000), vec![0.1, 0.2]);
    }

    #[test]
    fn skips_quiet_windows() {
        assert!(!has_speech(&vec![0.0; RATE * 10]));
        assert!(!has_speech(&vec![0.001; RATE * 10]));
        let mut talk = vec![0.0f32; RATE * 10];
        for (i, s) in talk.iter_mut().enumerate().take(RATE * 4) {
            *s = 0.2 * ((i as f32) * 0.05).sin();
        }
        assert!(has_speech(&talk));
    }

    #[test]
    fn hears_quiet_speech_over_room_noise() {
        // A laptop microphone across the room: speech peaking near 0.04 over faint hiss.
        let mut quiet = vec![0.0f32; RATE * 10];
        for (i, s) in quiet.iter_mut().enumerate() {
            let hiss = 0.0015 * ((i as f32) * 1.7).sin();
            let talk = if (RATE..RATE * 5).contains(&i) {
                0.03 * ((i as f32) * 0.05).sin()
            } else {
                0.0
            };
            *s = hiss + talk;
        }
        assert!(has_speech(&quiet));
        // Steady hum alone, however loud, isn't speech.
        let hum: Vec<f32> = (0..RATE * 10)
            .map(|i| 0.1 * ((i as f32) * 0.02).sin())
            .collect();
        assert!(!has_speech(&hum));
    }

    #[test]
    fn raises_quiet_sound() {
        let mut s = vec![0.04f32, -0.02];
        normalize(&mut s);
        assert!((s[0] - 0.5).abs() < 1e-6 && (s[1] + 0.25).abs() < 1e-6);
        let mut loud = vec![0.9f32];
        normalize(&mut loud);
        assert_eq!(loud, vec![0.9]);
        let mut faint = vec![0.001f32];
        normalize(&mut faint);
        assert!((faint[0] - 0.02).abs() < 1e-6);
    }

    #[test]
    fn cleans_invented_text() {
        assert_eq!(clean("[Music]"), "");
        assert_eq!(clean(" Terima kasih. "), "");
        assert_eq!(clean("(Selamat Selamat)"), "");
        assert_eq!(clean("buka [MUSIK] Yohanes 3:16"), "buka Yohanes 3:16");
        assert_eq!(
            clean("Terima kasih Tuhan untuk Mazmur 23"),
            "Terima kasih Tuhan untuk Mazmur 23"
        );
    }
}
