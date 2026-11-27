//! Audio playback on an output device the user picks (Preferences ▸ Audio).
//!
//! The webview can't choose an audio device on every platform, so Stagecast plays its own audio
//! here with rodio (cpal underneath: CoreAudio on macOS, WASAPI on Windows). There are two
//! channels, mixed onto the one device:
//! - **Music**: walk-in playlists. The operator window picks the next track when one ends.
//! - **Cue**: audio attached to a slide, or an audio item in the playlist.
//!
//! Everything passes through one output stage on its way to the device: the output volume and
//! the output delay (Preferences ▸ Audio), which holds the sound back to line it up with a
//! projector or LED wall that shows the picture late.
//!
//! One engine thread owns the device stream and both players (the stream must stay alive while
//! anything plays, and it isn't `Send` on every platform). Everything else talks to it through a
//! channel of commands. Like NDI, the engine outlives the operator window.

use std::collections::VecDeque;
use std::fs::File;
use std::io::BufReader;
use std::path::Path;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError, Sender};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

use rodio::cpal::traits::HostTrait;
use rodio::mixer::{Mixer, MixerSource};
use rodio::source::SineWave;
use rodio::{
    ChannelCount, Decoder, DeviceSinkBuilder, DeviceTrait, MixerDeviceSink, Player, Sample,
    SampleRate, Source,
};
use serde::Serialize;

/// Audio files, plus video files whose sound track plays alongside a live video background.
pub const AUDIO_EXT: [&str; 9] = [
    "mp3", "m4a", "aac", "wav", "flac", "ogg", "mp4", "m4v", "mov",
];
/// How often fades step and finished tracks are noticed.
const TICK: Duration = Duration::from_millis(20);
const END_CHECK: Duration = Duration::from_millis(250);
/// The longest output delay.
pub const MAX_DELAY_MS: u32 = 2000;
/// Output delay in ms and output volume (f32 bits; 1.0 = as recorded), read by the output stage.
static OUT_DELAY_MS: AtomicU32 = AtomicU32::new(0);
static OUT_GAIN: AtomicU32 = AtomicU32::new(0x3f80_0000);

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Channel {
    Music,
    Cue,
    /// The sound of the video on the media layer.
    Media,
}

impl Channel {
    pub fn parse(s: &str) -> Result<Channel, String> {
        match s {
            "music" => Ok(Channel::Music),
            "cue" => Ok(Channel::Cue),
            "media" => Ok(Channel::Media),
            _ => Err(format!("unknown audio channel: {s}")),
        }
    }
    fn index(self) -> usize {
        match self {
            Channel::Music => 0,
            Channel::Cue => 1,
            Channel::Media => 2,
        }
    }
    pub fn name(self) -> &'static str {
        match self {
            Channel::Music => "music",
            Channel::Cue => "cue",
            Channel::Media => "media",
        }
    }
}

/// Something the operator window should hear about.
pub enum Event {
    /// A track played to its end (not stopped).
    Ended { channel: Channel, path: String },
    /// The chosen device disappeared; playback moved to the system default.
    DeviceLost { device: String },
}

#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChannelStatus {
    pub playing: bool,
    pub paused: bool,
    pub path: Option<String>,
    pub position_ms: u64,
    pub duration_ms: Option<u64>,
    pub volume: f32,
}

#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    /// The device in use; `None` = the system default.
    pub device: Option<String>,
    /// Set when the chosen device couldn't be used and the default was used instead.
    pub device_note: Option<String>,
    pub music: ChannelStatus,
    pub cue: ChannelStatus,
    pub media: ChannelStatus,
    /// Blackout: cue and media are silent (music carries on).
    pub muted: bool,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceInfo {
    pub name: String,
    pub is_default: bool,
}

pub struct PlayArgs {
    pub path: String,
    pub volume: f32,
    pub looped: bool,
    pub fade_in_ms: u64,
    /// Where to start, for resuming part-way through.
    pub start_ms: u64,
}

enum Cmd {
    SetDevice(Option<String>, Sender<Status>),
    Play(Channel, PlayArgs, Sender<Result<Status, String>>),
    Stop(Channel, u64),
    Pause(Channel),
    Resume(Channel),
    Volume(Channel, f32),
    Seek(Channel, Duration),
    /// Blackout on or off: fades cue and media to silence and back.
    Mute(bool, u64),
    Status(Sender<Status>),
    /// A short tone through the output stage, to check the device, volume and delay.
    TestTone,
    /// From the device stream's error callback.
    StreamLost,
}

type EventSink = Box<dyn Fn(Event) + Send + Sync>;
static ON_EVENT: OnceLock<EventSink> = OnceLock::new();
static ENGINE: Mutex<Option<Sender<Cmd>>> = Mutex::new(None);

/// Sets where engine events go (called once at app start).
pub fn init(on_event: impl Fn(Event) + Send + Sync + 'static) {
    let _ = ON_EVENT.set(Box::new(on_event));
}

fn emit(e: Event) {
    if let Some(f) = ON_EVENT.get() {
        f(e);
    }
}

/// The engine's command channel, starting the engine thread on first use.
fn engine() -> Result<Sender<Cmd>, String> {
    let mut guard = ENGINE.lock().unwrap_or_else(|p| p.into_inner());
    if let Some(tx) = guard.as_ref() {
        return Ok(tx.clone());
    }
    let (tx, rx) = mpsc::channel();
    let own = tx.clone();
    std::thread::Builder::new()
        .name("stagecast-audio".into())
        .spawn(move || Engine::new(own).run(rx))
        .map_err(|e| format!("audio could not start: {e}"))?;
    *guard = Some(tx.clone());
    Ok(tx)
}

fn send(cmd: Cmd) -> Result<(), String> {
    engine()?
        .send(cmd)
        .map_err(|_| "the audio engine stopped".to_string())
}

fn ask<T>(make: impl FnOnce(Sender<T>) -> Cmd) -> Result<T, String> {
    let (tx, rx) = mpsc::channel();
    send(make(tx))?;
    rx.recv_timeout(Duration::from_secs(10))
        .map_err(|_| "the audio engine didn't answer".to_string())
}

// ---------------------------------------------------------------- public API

/// Output devices, the system default first.
pub fn devices() -> Result<Vec<DeviceInfo>, String> {
    let host = rodio::cpal::default_host();
    let default_name = host.default_output_device().and_then(|d| device_name(&d));
    let mut out: Vec<DeviceInfo> = host
        .output_devices()
        .map_err(|e| format!("could not list audio devices: {e}"))?
        .filter_map(|d| device_name(&d))
        .map(|name| DeviceInfo {
            is_default: Some(&name) == default_name.as_ref(),
            name,
        })
        .collect();
    out.sort_by_key(|d| !d.is_default);
    out.dedup_by(|a, b| a.name == b.name);
    Ok(out)
}

/// Input devices (microphones, audio interfaces, capture cards' sound), the system default first.
/// The live stream records one of these (stream.rs).
pub fn input_devices() -> Result<Vec<DeviceInfo>, String> {
    let host = rodio::cpal::default_host();
    let default_name = host.default_input_device().and_then(|d| device_name(&d));
    let mut out: Vec<DeviceInfo> = host
        .input_devices()
        .map_err(|e| format!("could not list audio inputs: {e}"))?
        .filter_map(|d| device_name(&d))
        .map(|name| DeviceInfo {
            is_default: Some(&name) == default_name.as_ref(),
            name,
        })
        .collect();
    out.sort_by_key(|d| !d.is_default);
    out.dedup_by(|a, b| a.name == b.name);
    Ok(out)
}

pub fn set_device(name: Option<String>) -> Result<Status, String> {
    ask(|tx| Cmd::SetDevice(name, tx))
}

pub fn play(channel: Channel, args: PlayArgs) -> Result<Status, String> {
    check_path(&args.path)?;
    ask(|tx| Cmd::Play(channel, args, tx))?
}

pub fn stop(channel: Channel, fade_ms: u64) -> Result<(), String> {
    send(Cmd::Stop(channel, fade_ms))
}

pub fn pause(channel: Channel) -> Result<(), String> {
    send(Cmd::Pause(channel))
}

pub fn resume(channel: Channel) -> Result<(), String> {
    send(Cmd::Resume(channel))
}

pub fn volume(channel: Channel, v: f32) -> Result<(), String> {
    send(Cmd::Volume(channel, v.clamp(0.0, 1.0)))
}

pub fn seek(channel: Channel, position_ms: u64) -> Result<(), String> {
    send(Cmd::Seek(channel, Duration::from_millis(position_ms)))
}

pub fn mute(on: bool, fade_ms: u64) -> Result<(), String> {
    send(Cmd::Mute(on, fade_ms))
}

pub fn status() -> Result<Status, String> {
    ask(Cmd::Status)
}

/// Sets the output delay and volume (0–2; 1 = as recorded). Applies at once to everything playing.
pub fn set_output(delay_ms: u32, volume: f32) {
    OUT_DELAY_MS.store(delay_ms.min(MAX_DELAY_MS), Ordering::Relaxed);
    OUT_GAIN.store(volume.clamp(0.0, 2.0).to_bits(), Ordering::Relaxed);
}

pub fn test_tone() -> Result<(), String> {
    send(Cmd::TestTone)
}

/// How many samples (all channels) a delay is.
pub fn delay_samples(delay_ms: u32, rate: u32, channels: u16) -> usize {
    (delay_ms.min(MAX_DELAY_MS) as u64 * rate as u64 / 1000) as usize * channels as usize
}

/// The output stage: everything the app plays, at the output volume and held back by the output
/// delay. It never ends (silence while nothing plays), so it stays on the device's mixer.
struct OutputStage {
    inner: MixerSource,
    buf: VecDeque<Sample>,
    channels: ChannelCount,
    rate: SampleRate,
    /// Position in the current frame (one sample per channel).
    pos: u16,
}

impl OutputStage {
    fn new(inner: MixerSource) -> OutputStage {
        OutputStage {
            channels: inner.channels(),
            rate: inner.sample_rate(),
            inner,
            buf: VecDeque::new(),
            pos: 0,
        }
    }
}

impl Iterator for OutputStage {
    type Item = Sample;
    fn next(&mut self) -> Option<Sample> {
        let ch = self.channels.get();
        if self.pos == 0 {
            // Between frames: lengthen or shorten the delay to what's set (a short gap or skip).
            let want = delay_samples(OUT_DELAY_MS.load(Ordering::Relaxed), self.rate.get(), ch);
            if self.buf.len() < want {
                self.buf.resize(want, 0.0);
            } else if self.buf.len() > want {
                self.buf.drain(..self.buf.len() - want);
            }
        }
        self.pos = (self.pos + 1) % ch;
        let gain = f32::from_bits(OUT_GAIN.load(Ordering::Relaxed));
        let s = self.inner.next().unwrap_or(0.0) * gain as Sample;
        if self.buf.is_empty() {
            return Some(s);
        }
        self.buf.push_back(s);
        self.buf.pop_front()
    }
}

impl Source for OutputStage {
    fn current_span_len(&self) -> Option<usize> {
        None
    }
    fn channels(&self) -> ChannelCount {
        self.channels
    }
    fn sample_rate(&self) -> SampleRate {
        self.rate
    }
    fn total_duration(&self) -> Option<Duration> {
        None
    }
}

// ---------------------------------------------------------------- pure helpers

/// Volume `elapsed` into a fade from `from` to `to` lasting `total`.
pub fn fade_volume(from: f32, to: f32, elapsed: Duration, total: Duration) -> f32 {
    if total.is_zero() || elapsed >= total {
        return to;
    }
    let t = elapsed.as_secs_f32() / total.as_secs_f32();
    from + (to - from) * t
}

/// Index of the wanted device in `names`; `None` means use the system default
/// (nothing wanted, or the wanted device isn't connected).
pub fn pick_device(names: &[String], wanted: Option<&str>) -> Option<usize> {
    let wanted = wanted?.trim();
    if wanted.is_empty() {
        return None;
    }
    names.iter().position(|n| n == wanted)
}

/// Only existing files with an audio extension are played.
pub fn check_path(path: &str) -> Result<(), String> {
    let p = Path::new(path);
    let ext = p
        .extension()
        .and_then(|e| e.to_str())
        .map(str::to_ascii_lowercase)
        .unwrap_or_default();
    if !AUDIO_EXT.contains(&ext.as_str()) {
        return Err(format!("not an audio file Sanctuary Deck can play: {path}"));
    }
    if !p.is_file() {
        return Err(format!("audio file not found: {path}"));
    }
    Ok(())
}

fn device_name(d: &rodio::Device) -> Option<String> {
    d.description().ok().map(|desc| desc.name().to_string())
}

// ---------------------------------------------------------------- engine thread

struct Fade {
    from: f32,
    to: f32,
    start: Instant,
    total: Duration,
    /// Stop the track when the fade ends (a fade-out).
    then_stop: bool,
}

#[derive(Default)]
struct Track {
    player: Option<Player>,
    path: Option<String>,
    looped: bool,
    /// The volume asked for; fades move towards it.
    volume: f32,
    duration: Option<Duration>,
    fade: Option<Fade>,
}

impl Track {
    fn clear(&mut self) {
        if let Some(p) = self.player.take() {
            p.stop();
        }
        self.path = None;
        self.duration = None;
        self.fade = None;
    }

    fn status(&self) -> ChannelStatus {
        let playing = self.player.as_ref().is_some_and(|p| !p.empty());
        ChannelStatus {
            playing,
            paused: self.player.as_ref().is_some_and(|p| p.is_paused()),
            path: self.path.clone(),
            position_ms: self
                .player
                .as_ref()
                .map(|p| p.get_pos().as_millis() as u64)
                .unwrap_or(0),
            duration_ms: self.duration.map(|d| d.as_millis() as u64),
            volume: self.volume,
        }
    }
}

/// What a channel was playing, so it can carry on after a device switch.
struct Resume {
    channel: Channel,
    path: String,
    looped: bool,
    volume: f32,
    pos: Duration,
    paused: bool,
}

struct Engine {
    me: Sender<Cmd>,
    sink: Option<MixerDeviceSink>,
    /// Where the players connect: the output stage's input.
    mix: Option<Mixer>,
    /// The device the user chose (`None` = system default).
    wanted: Option<String>,
    /// The device actually open.
    device: Option<String>,
    note: Option<String>,
    tracks: [Track; 3],
    muted: bool,
}

impl Engine {
    fn new(me: Sender<Cmd>) -> Engine {
        Engine {
            me,
            sink: None,
            mix: None,
            wanted: None,
            device: None,
            note: None,
            tracks: [Track::default(), Track::default(), Track::default()],
            muted: false,
        }
    }

    fn run(mut self, rx: Receiver<Cmd>) {
        let mut last_end_check = Instant::now();
        loop {
            match rx.recv_timeout(TICK) {
                Ok(cmd) => self.handle(cmd),
                Err(RecvTimeoutError::Timeout) => {}
                Err(RecvTimeoutError::Disconnected) => return,
            }
            self.step_fades();
            if last_end_check.elapsed() >= END_CHECK {
                last_end_check = Instant::now();
                self.check_ended();
            }
        }
    }

    fn handle(&mut self, cmd: Cmd) {
        match cmd {
            Cmd::SetDevice(name, reply) => {
                self.wanted = name.filter(|n| !n.trim().is_empty());
                self.reopen();
                let _ = reply.send(self.status());
            }
            Cmd::Play(ch, args, reply) => {
                let result = self.play(ch, args).map(|_| self.status());
                let _ = reply.send(result);
            }
            Cmd::Stop(ch, fade_ms) => self.stop(ch, fade_ms),
            Cmd::Pause(ch) => {
                if let Some(p) = &self.tracks[ch.index()].player {
                    p.pause();
                }
            }
            Cmd::Resume(ch) => {
                if let Some(p) = &self.tracks[ch.index()].player {
                    p.play();
                }
            }
            Cmd::Volume(ch, v) => {
                let heard = self.heard(ch, v);
                let t = &mut self.tracks[ch.index()];
                t.volume = v;
                if t.fade.is_none()
                    && let Some(p) = &t.player
                {
                    p.set_volume(heard);
                }
            }
            Cmd::Seek(ch, pos) => {
                if let Some(p) = &self.tracks[ch.index()].player
                    && let Err(e) = p.try_seek(pos)
                {
                    eprintln!("audio: could not seek {}: {e}", ch.name());
                }
            }
            Cmd::Mute(on, fade_ms) => {
                self.muted = on;
                for ch in [Channel::Cue, Channel::Media] {
                    let t = &self.tracks[ch.index()];
                    let to = self.heard(ch, t.volume);
                    let t = &mut self.tracks[ch.index()];
                    let Some(p) = &t.player else { continue };
                    // A fade-out to stop keeps going; muting doesn't bring a stopping track back.
                    if t.fade.as_ref().is_some_and(|f| f.then_stop) {
                        continue;
                    }
                    t.fade = Some(Fade {
                        from: p.volume(),
                        to,
                        start: Instant::now(),
                        total: Duration::from_millis(fade_ms),
                        then_stop: false,
                    });
                }
            }
            Cmd::Status(reply) => {
                let _ = reply.send(self.status());
            }
            Cmd::TestTone => {
                if let Err(e) = self.ensure_sink() {
                    eprintln!("audio: {e}");
                } else if let Some(mix) = &self.mix {
                    let tone = SineWave::new(660.0)
                        .take_duration(Duration::from_millis(700))
                        .fade_in(Duration::from_millis(15))
                        .amplify(0.2);
                    mix.add(tone);
                }
            }
            Cmd::StreamLost => {
                let lost = self
                    .device
                    .clone()
                    .unwrap_or_else(|| "the audio device".into());
                eprintln!("audio: stream lost on {lost}; switching to the system default");
                // Fall back to the default until the user picks again.
                let wanted = self.wanted.take();
                self.reopen();
                self.wanted = wanted;
                self.note = Some(format!("{lost} was disconnected; using the system default"));
                emit(Event::DeviceLost { device: lost });
            }
        }
    }

    fn status(&self) -> Status {
        Status {
            device: self.device.clone(),
            device_note: self.note.clone(),
            music: self.tracks[0].status(),
            cue: self.tracks[1].status(),
            media: self.tracks[2].status(),
            muted: self.muted,
        }
    }

    /// The volume a channel is heard at: silent during a blackout, except the music.
    fn heard(&self, ch: Channel, volume: f32) -> f32 {
        if self.muted && ch != Channel::Music {
            0.0
        } else {
            volume
        }
    }

    /// Opens the device stream if none is open yet.
    fn ensure_sink(&mut self) -> Result<(), String> {
        if self.sink.is_some() {
            return Ok(());
        }
        let host = rodio::cpal::default_host();
        let mut note = None;
        let mut chosen = None;
        if let Some(want) = self.wanted.as_deref() {
            let all: Vec<rodio::Device> = host
                .output_devices()
                .map(|it| it.collect())
                .unwrap_or_default();
            let names: Vec<String> = all
                .iter()
                .map(|d| device_name(d).unwrap_or_default())
                .collect();
            match pick_device(&names, Some(want)) {
                Some(i) => chosen = all.into_iter().nth(i).map(|d| (d, names[i].clone())),
                None => note = Some(format!("{want} isn't connected; using the system default")),
            }
        }
        let (device, name) = match chosen {
            Some((d, n)) => (d, Some(n)),
            None => (
                host.default_output_device()
                    .ok_or("no audio output device found")?,
                None,
            ),
        };
        let me = self.me.clone();
        let mut sink = DeviceSinkBuilder::from_device(device)
            .map_err(|e| format!("could not open the audio device: {e}"))?
            .with_error_callback(move |err| {
                if matches!(
                    err,
                    rodio::cpal::StreamError::DeviceNotAvailable
                        | rodio::cpal::StreamError::StreamInvalidated
                ) {
                    let _ = me.send(Cmd::StreamLost);
                }
            })
            .open_sink_or_fallback()
            .map_err(|e| format!("could not open the audio device: {e}"))?;
        sink.log_on_drop(false);
        let cfg = sink.config();
        let (mix, stage) = rodio::mixer::mixer(cfg.channel_count(), cfg.sample_rate());
        sink.mixer().add(OutputStage::new(stage));
        self.mix = Some(mix);
        self.sink = Some(sink);
        self.device = name;
        self.note = note;
        Ok(())
    }

    /// Switches device, carrying on whatever was playing from where it was.
    fn reopen(&mut self) {
        let resume: Vec<Resume> = [Channel::Music, Channel::Cue, Channel::Media]
            .into_iter()
            .filter_map(|channel| {
                let t = &self.tracks[channel.index()];
                let p = t.player.as_ref()?;
                if p.empty() {
                    return None;
                }
                Some(Resume {
                    channel,
                    path: t.path.clone()?,
                    looped: t.looped,
                    volume: t.volume,
                    pos: p.get_pos(),
                    paused: p.is_paused(),
                })
            })
            .collect();
        for t in &mut self.tracks {
            t.clear();
        }
        self.sink = None;
        self.mix = None;
        if let Err(e) = self.ensure_sink() {
            eprintln!("audio: {e}");
            return;
        }
        for r in resume {
            let args = PlayArgs {
                path: r.path,
                volume: r.volume,
                looped: r.looped,
                fade_in_ms: 0,
                start_ms: 0,
            };
            if let Err(e) = self.play(r.channel, args) {
                eprintln!("audio: could not resume {}: {e}", r.channel.name());
                continue;
            }
            if let Some(p) = &self.tracks[r.channel.index()].player {
                // Not every format can seek; then the track starts again from the top.
                let _ = p.try_seek(r.pos);
                if r.paused {
                    p.pause();
                }
            }
        }
    }

    fn play(&mut self, ch: Channel, args: PlayArgs) -> Result<(), String> {
        self.ensure_sink()?;
        let Some(mix) = &self.mix else {
            return Err("no audio device".into());
        };
        let file =
            File::open(&args.path).map_err(|e| format!("could not open {}: {e}", args.path))?;
        let len = file.metadata().map(|m| m.len()).unwrap_or(0);
        let hint = Path::new(&args.path)
            .extension()
            .and_then(|e| e.to_str())
            .unwrap_or("")
            .to_ascii_lowercase();
        let builder = Decoder::builder()
            .with_data(BufReader::new(file))
            .with_byte_len(len)
            .with_seekable(true)
            .with_hint(&hint);
        let player = Player::connect_new(mix);
        let volume = args.volume.clamp(0.0, 1.0);
        let heard = self.heard(ch, volume);
        let fade_in = Duration::from_millis(args.fade_in_ms);
        player.set_volume(if fade_in.is_zero() { heard } else { 0.0 });
        let duration = if args.looped {
            let d = builder
                .build_looped()
                .map_err(|e| format!("could not play {}: {e}", args.path))?;
            player.append(d);
            None
        } else {
            let d = builder
                .build()
                .map_err(|e| format!("could not play {}: {e}", args.path))?;
            let total = d.total_duration();
            player.append(d);
            total
        };
        if args.start_ms > 0
            && let Err(e) = player.try_seek(Duration::from_millis(args.start_ms))
        {
            eprintln!("audio: could not start {} part-way: {e}", args.path);
        }
        let t = &mut self.tracks[ch.index()];
        t.clear();
        t.player = Some(player);
        t.path = Some(args.path);
        t.looped = args.looped;
        t.volume = volume;
        t.duration = duration;
        t.fade = (!fade_in.is_zero()).then(|| Fade {
            from: 0.0,
            to: heard,
            start: Instant::now(),
            total: fade_in,
            then_stop: false,
        });
        Ok(())
    }

    fn stop(&mut self, ch: Channel, fade_ms: u64) {
        let t = &mut self.tracks[ch.index()];
        let Some(p) = &t.player else {
            return;
        };
        if fade_ms == 0 || p.is_paused() {
            t.clear();
            return;
        }
        t.fade = Some(Fade {
            from: p.volume(),
            to: 0.0,
            start: Instant::now(),
            total: Duration::from_millis(fade_ms),
            then_stop: true,
        });
    }

    fn step_fades(&mut self) {
        for t in &mut self.tracks {
            let Some(f) = &t.fade else { continue };
            let elapsed = f.start.elapsed();
            let v = fade_volume(f.from, f.to, elapsed, f.total);
            if let Some(p) = &t.player {
                p.set_volume(v);
            }
            if elapsed >= f.total {
                let stop = f.then_stop;
                t.fade = None;
                if stop {
                    t.clear();
                }
            }
        }
    }

    fn check_ended(&mut self) {
        for ch in [Channel::Music, Channel::Cue, Channel::Media] {
            let t = &mut self.tracks[ch.index()];
            let ended = t.player.as_ref().is_some_and(|p| p.empty());
            if ended {
                let path = t.path.clone().unwrap_or_default();
                t.clear();
                emit(Event::Ended { channel: ch, path });
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn output_stage_holds_sound_back() {
        assert_eq!(delay_samples(100, 48_000, 2), 9_600);
        assert_eq!(
            delay_samples(10_000, 48_000, 1),
            96_000,
            "capped at the longest delay"
        );
        let (mix, src) = rodio::mixer::mixer(
            ChannelCount::new(1).unwrap(),
            SampleRate::new(1000).unwrap(),
        );
        mix.add(rodio::buffer::SamplesBuffer::new(
            ChannelCount::new(1).unwrap(),
            SampleRate::new(1000).unwrap(),
            vec![1.0; 20],
        ));
        let mut stage = OutputStage::new(src);
        OUT_DELAY_MS.store(10, Ordering::Relaxed);
        let first: Vec<Sample> = (&mut stage).take(10).collect();
        let next: Vec<Sample> = (&mut stage).take(10).collect();
        OUT_DELAY_MS.store(0, Ordering::Relaxed);
        assert!(
            first.iter().all(|&s| s == 0.0),
            "10 ms of silence first: {first:?}"
        );
        assert!(next.iter().all(|&s| s == 1.0), "then the sound: {next:?}");
    }

    #[test]
    fn fade_goes_from_start_to_end() {
        let total = Duration::from_millis(1000);
        assert_eq!(fade_volume(1.0, 0.0, Duration::ZERO, total), 1.0);
        assert!((fade_volume(1.0, 0.0, Duration::from_millis(500), total) - 0.5).abs() < 1e-6);
        assert_eq!(
            fade_volume(1.0, 0.0, Duration::from_millis(1500), total),
            0.0
        );
        assert_eq!(fade_volume(0.2, 0.8, Duration::ZERO, Duration::ZERO), 0.8);
    }

    #[test]
    fn blackout_silences_cue_and_media_but_not_music() {
        let (tx, _rx) = mpsc::channel();
        let mut e = Engine::new(tx);
        assert_eq!(e.heard(Channel::Media, 0.8), 0.8);
        e.muted = true;
        assert_eq!(e.heard(Channel::Media, 0.8), 0.0);
        assert_eq!(e.heard(Channel::Cue, 0.8), 0.0);
        assert_eq!(e.heard(Channel::Music, 0.8), 0.8);
    }

    #[test]
    fn channels_parse_by_name() {
        assert_eq!(Channel::parse("media"), Ok(Channel::Media));
        assert!(Channel::parse("other").is_err());
    }

    #[test]
    fn picks_the_named_device_or_the_default() {
        let names = vec!["MacBook Speakers".to_string(), "USB Audio".to_string()];
        assert_eq!(pick_device(&names, Some("USB Audio")), Some(1));
        assert_eq!(pick_device(&names, Some("Gone")), None);
        assert_eq!(pick_device(&names, Some("  ")), None);
        assert_eq!(pick_device(&names, None), None);
    }

    #[test]
    fn only_audio_files_are_played() {
        assert!(
            check_path("/tmp/x.txt")
                .unwrap_err()
                .contains("not an audio file")
        );
        assert!(
            check_path("/definitely/missing.mp3")
                .unwrap_err()
                .contains("not found")
        );
    }

    #[test]
    fn channels_parse() {
        assert_eq!(Channel::parse("music"), Ok(Channel::Music));
        assert_eq!(Channel::parse("cue"), Ok(Channel::Cue));
        assert!(Channel::parse("x").is_err());
    }
}

/// Real-device check, run by hand: `STAGECAST_AUDIO_TEST=/path/a.mp3,/path/b.m4a cargo test -- --ignored audio_spike --nocapture`
#[cfg(test)]
mod spike {
    use super::*;

    #[test]
    #[ignore]
    fn audio_spike() {
        let list = devices().expect("devices");
        println!("devices: {list:?}");
        let files = std::env::var("STAGECAST_AUDIO_TEST").expect("set STAGECAST_AUDIO_TEST");
        let (tx, rx) = mpsc::channel::<String>();
        let tx = Mutex::new(tx);
        init(move |e| {
            if let Event::Ended { path, .. } = e {
                let _ = tx.lock().unwrap().send(path);
            }
        });
        // Play through a silent device when there is one, so the test doesn't beep.
        if let Some(quiet) = list.iter().find(|d| d.name.contains("NDI")) {
            let st = set_device(Some(quiet.name.clone())).expect("set device");
            println!("playing on: {:?}", st.device);
        }
        for path in files.split(',') {
            let st = play(
                Channel::Cue,
                PlayArgs {
                    path: path.into(),
                    volume: 0.02,
                    looped: false,
                    fade_in_ms: 200,
                    start_ms: 0,
                },
            )
            .expect("play");
            println!(
                "{path}: device {:?}, duration {:?} ms",
                st.device, st.cue.duration_ms
            );
            let ended = rx
                .recv_timeout(Duration::from_secs(6))
                .expect("ended event");
            println!("ended: {ended}");
        }
        // Device switch by name (the first listed device), then back to the default.
        let st = set_device(Some(list[list.len() - 1].name.clone())).expect("set device");
        println!("switched: {:?} note {:?}", st.device, st.device_note);
        let st = set_device(Some("No Such Device".into())).expect("set missing");
        println!("missing: {:?} note {:?}", st.device, st.device_note);
    }
}
