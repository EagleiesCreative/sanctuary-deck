// ---------------------------------------------------------------- audio: walk-in music and slide audio

// Audio plays in the Rust engine (src-tauri/src/audio.rs) on the device chosen in Preferences ▸ Audio.
// Music = walk-in playlists (this module picks the next track when one ends).
// Cue = audio attached to a slide, an audio item in the playlist, or the sound of a live video background.
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { ask, open } from "@tauri-apps/plugin-dialog";
import { loadAudioOutput, outputArgs } from "../shared/audio-settings";
import { hydrateIcons } from "../shared/icons";
import { nextPos, playOrder, prevPos, removeTrack } from "../shared/music";
import { fmtTimer } from "../shared/render";
import { uid } from "../shared/store";
import type { Background, MediaItem, MusicPlaylist, SlideAudio } from "../shared/types";
import { $, AUDIO_EXT, baseName, delegate, esc, toast } from "./dom";
import { addMediaPaths } from "./media";
import { lib, persist } from "./state";

interface ChannelStatus {
  playing: boolean;
  paused: boolean;
  path: string | null;
  positionMs: number;
  durationMs: number | null;
  volume: number;
}
interface AudioStatus {
  device: string | null;
  deviceNote: string | null;
  music: ChannelStatus;
  cue: ChannelStatus;
  media: ChannelStatus;
  muted: boolean;
}

const DEVICE_KEY = "stagecast.audio.device";
const MUSIC_KEY = "stagecast.music.playlist";
const VOLUME_KEY = "stagecast.music.volume";

/** The walk-in player. `order` holds track indexes; `pos` is where in `order` we are. */
const music = { playlistId: "", order: [] as number[], pos: -1, playing: false, paused: false, failures: 0 };
const cue = { playing: false, path: "", name: "", fromVideo: false };
let lastStatus: AudioStatus | null = null;
let lastError = 0;

const playlist = (): MusicPlaylist | undefined => lib.musicPlaylists.find((p) => p.id === music.playlistId);
const media = (id: string | undefined): MediaItem | undefined => lib.media.find((m) => m.id === id);
const trackName = (path: string | null | undefined): string => {
  if (!path) return "";
  return lib.media.find((m) => m.path === path)?.name ?? baseName(path).replace(/\.[^.]+$/, "");
};
const musicVolume = (): number => Number($<HTMLInputElement>("mu-vol").value) / 100;

/** One message every 10 s at most, so a broken playlist can't flood the screen. */
function warn(text: string): void {
  if (Date.now() - lastError < 10_000) return;
  lastError = Date.now();
  toast(text);
}

// ---- music

async function playPos(): Promise<void> {
  const pl = playlist();
  const trackId = pl?.trackIds[music.order[music.pos]];
  const item = media(trackId);
  if (!pl || !item) {
    stopState();
    return;
  }
  try {
    await invoke("audio_play", { channel: "music", path: item.path, volume: musicVolume(), fadeInMs: 0 });
    music.playing = true;
    music.paused = false;
    music.failures = 0;
  } catch (err) {
    console.error("music track not played", err);
    warn(`Could not play “${item.name}”: ${String(err)}`);
    music.failures++;
    // Skip a broken track, but give up after a whole lap of failures.
    const next = nextPos(music.order, music.pos, pl.loop);
    if (next === null || music.failures >= pl.trackIds.length) stopState();
    else {
      music.pos = next;
      await playPos();
      return;
    }
  }
  renderAudio();
}

function stopState(): void {
  music.playing = false;
  music.paused = false;
  music.pos = -1;
  renderAudio();
}

/** Starts the playlist (or a given one) from `trackIndex`. */
export async function musicPlay(playlistId?: string, trackIndex = 0): Promise<void> {
  if (playlistId) selectPlaylist(playlistId);
  const pl = playlist();
  if (!pl?.trackIds.length) {
    toast("This music playlist has no tracks yet");
    return;
  }
  music.order = playOrder(pl.trackIds.length, trackIndex, pl.shuffle);
  music.pos = 0;
  await playPos();
}

/** Fades the music out over the playlist's fade time. */
export function musicStop(): void {
  const fadeMs = playlist()?.fadeMs ?? 3000;
  void invoke("audio_control", { channel: "music", action: "stop", fadeMs }).catch(() => undefined);
  stopState();
}

async function musicStep(dir: 1 | -1): Promise<void> {
  const pl = playlist();
  if (!pl || !music.playing) return void musicPlay();
  const to = dir === 1 ? nextPos(music.order, music.pos, true) : prevPos(music.order, music.pos, pl.loop);
  if (to === null) return;
  music.pos = to;
  await playPos();
}

function togglePlay(): void {
  if (!music.playing) {
    void musicPlay();
    return;
  }
  music.paused = !music.paused;
  void invoke("audio_control", { channel: "music", action: music.paused ? "pause" : "resume" }).catch(() => undefined);
  renderAudio();
}

function onMusicEnded(): void {
  const pl = playlist();
  if (!pl || !music.playing) return;
  const next = nextPos(music.order, music.pos, pl.loop);
  if (next === null) {
    stopState();
    return;
  }
  music.pos = next;
  void playPos();
}

// ---- cue (slide and playlist audio)

/** Plays a slide's audio. A looping deck that comes back to the same, still-playing audio doesn't restart it. */
export function playSlideAudio(a: SlideAudio, fromVideo = false, onStart?: () => void): void {
  if (cue.playing && cue.path === a.path) return;
  void invoke("audio_play", { channel: "cue", path: a.path, volume: a.volume ?? 1, looped: !!a.loop, fadeInMs: 0 })
    .then(() => {
      cue.playing = true;
      cue.path = a.path;
      cue.name = a.name;
      cue.fromVideo = fromVideo;
      if (a.fadeMusic && music.playing) musicStop();
      renderCue();
      onStart?.();
    })
    .catch((err: unknown) => {
      // A video with no sound track (or a format the engine can't read) just stays silent.
      if (fromVideo) {
        if (cue.fromVideo) stopCue(300);
        return;
      }
      warn(`Could not play “${a.name}”: ${String(err)}`);
    });
}

/**
 * Plays the sound of a live video background on Cue, looped like the picture (videos stay muted
 * in the output windows, so the sound follows the device chosen in Preferences ▸ Audio).
 * Anything else on screen stops a video's sound; slide audio is left alone. `onStart` runs once the
 * sound has really started, so the pictures can be lined up with it.
 */
export function syncVideoSound(bg: Background | null, onStart?: () => void): void {
  if (bg?.kind === "video") playSlideAudio({ path: bg.path, name: baseName(bg.path), loop: true }, true, onStart);
  else if (cue.fromVideo) stopCue(300);
}

export function stopCue(fadeMs = 500): void {
  void invoke("audio_control", { channel: "cue", action: "stop", fadeMs }).catch(() => undefined);
  cue.playing = false;
  cue.path = "";
  cue.fromVideo = false;
  renderCue();
}

/** Plays an audio file from the media library on Cue (clicking an audio tile). */
export function previewAudio(item: MediaItem): void {
  playSlideAudio({ path: item.path, name: item.name });
}

// ---- view

function selectPlaylist(id: string): void {
  if (id === music.playlistId) return;
  if (music.playing) musicStop();
  music.playlistId = id;
  try {
    localStorage.setItem(MUSIC_KEY, id);
  } catch {
    /* remembered for this session only */
  }
}

/** The slide audio playing on Cue, for the timeline player; `null` when nothing plays. */
export function cueState(): { name: string; positionMs: number; durationMs: number | null; paused: boolean } | null {
  const st = lastStatus?.cue;
  if (!cue.playing || cue.fromVideo || !st?.playing) return null;
  return { name: cue.name, positionMs: st.positionMs, durationMs: st.durationMs, paused: st.paused };
}

export function cuePause(pause: boolean): void {
  void invoke("audio_control", { channel: "cue", action: pause ? "pause" : "resume" }).catch(() => undefined);
  if (lastStatus) lastStatus.cue.paused = pause;
}

export function cueSeek(ms: number): void {
  void invoke("audio_control", { channel: "cue", action: "seek", positionMs: Math.max(0, Math.round(ms)) }).catch(() => undefined);
  if (lastStatus) lastStatus.cue.positionMs = ms;
}

function renderCue(): void {
  $("cue-line").hidden = !cue.playing;
  $("cue-name").textContent = cue.name;
}

export function renderAudio(): void {
  if (!playlist() && lib.musicPlaylists.length) music.playlistId = lib.musicPlaylists[0].id;
  const pl = playlist();
  const select = $<HTMLSelectElement>("mu-playlist");
  select.innerHTML = lib.musicPlaylists.length
    ? lib.musicPlaylists.map((p) => `<option value="${esc(p.id)}"${p.id === music.playlistId ? " selected" : ""}>${esc(p.name)}</option>`).join("")
    : `<option value="">No music playlists</option>`;
  select.disabled = !lib.musicPlaylists.length;
  $<HTMLButtonElement>("mu-del").disabled = !pl;
  $<HTMLButtonElement>("mu-rename").disabled = !pl;
  $<HTMLButtonElement>("mu-add").disabled = !pl;
  const current = music.playing ? music.order[music.pos] : -1;
  $("mu-tracks").innerHTML = pl
    ? pl.trackIds
        .map((id, i) => {
          const m = media(id);
          return `<li class="au-track${i === current ? " on" : ""}" data-act="track" data-i="${i}" tabindex="0" role="button" title="Play from here">
            <span class="grow">${esc(m?.name ?? "(missing file)")}</span>
            <button class="btn icon quiet" data-act="track-del" data-i="${i}" aria-label="Remove ${esc(m?.name ?? "track")}"><span data-icon="x" data-size="9"></span></button>
          </li>`;
        })
        .join("") || `<li class="faint au-empty">Add tracks with “+ Tracks…”.</li>`
    : `<li class="faint au-empty">Make a music playlist with + to play walk-in music.</li>`;
  hydrateIcons($("mu-tracks"));
  $("mu-shuffle").setAttribute("aria-pressed", String(!!pl?.shuffle));
  $("mu-loop").setAttribute("aria-pressed", String(!!pl?.loop));
  $<HTMLInputElement>("mu-fade").value = String(Math.round((pl?.fadeMs ?? 3000) / 1000));
  const playBtn = $("mu-play");
  const showPause = music.playing && !music.paused;
  playBtn.setAttribute("aria-pressed", String(showPause));
  playBtn.title = showPause ? "Pause" : "Play";
  playBtn.innerHTML = `<span data-icon="${showPause ? "pause" : "play"}" data-size="11"></span>`;
  hydrateIcons(playBtn);
  renderNow();
  renderCue();
}

function renderNow(): void {
  const st = lastStatus?.music;
  if (!music.playing || !st?.path) {
    $("mu-now").textContent = "Not playing";
    return;
  }
  const time = st.durationMs ? `${fmtTimer(st.positionMs)} / ${fmtTimer(st.durationMs)}` : fmtTimer(st.positionMs);
  $("mu-now").textContent = `${music.paused ? "Paused" : "Now"}: ${trackName(st.path)} · ${time}`;
}

/** Polls the engine for positions while something plays. */
async function poll(): Promise<void> {
  if (!music.playing && !cue.playing) return;
  try {
    lastStatus = await invoke<AudioStatus>("audio_status");
    if (cue.playing && !lastStatus.cue.playing) {
      cue.playing = false;
      renderCue();
    }
    renderNow();
  } catch {
    /* the next poll tries again */
  }
}

function updatePlaylist(change: Partial<MusicPlaylist>): void {
  const pl = playlist();
  if (!pl) return;
  Object.assign(pl, change);
  persist();
  renderAudio();
}

async function addTracks(): Promise<void> {
  const pl = playlist();
  if (!pl) return;
  const picked = await open({ multiple: true, filters: [{ name: "Audio", extensions: AUDIO_EXT }] });
  const paths = Array.isArray(picked) ? picked : picked ? [picked] : [];
  if (!paths.length) return;
  addMediaPaths(paths);
  for (const p of paths) {
    const m = lib.media.find((x) => x.path === p && x.kind === "audio");
    if (m && !pl.trackIds.includes(m.id)) pl.trackIds.push(m.id);
  }
  // Keep the shuffle order valid if tracks are added while playing.
  if (music.playing) {
    const current = music.order[music.pos];
    music.order = [...music.order, ...pl.trackIds.map((_, i) => i).filter((i) => !music.order.includes(i))];
    music.pos = music.order.indexOf(current);
  }
  persist();
  renderAudio();
}

/** Picks up what the engine is playing (it outlives this window), and the saved device, volume and delay. */
async function restore(): Promise<void> {
  try {
    await invoke("audio_set_output", outputArgs(loadAudioOutput()));
    const device = localStorage.getItem(DEVICE_KEY);
    if (device) await invoke("audio_set_device", { name: device });
  } catch (err) {
    toast(`Audio device could not be set: ${String(err)}`);
  }
  try {
    lastStatus = await invoke<AudioStatus>("audio_status");
    const pl = playlist();
    const playingPath = lastStatus.music.playing ? lastStatus.music.path : null;
    const at = pl && playingPath ? pl.trackIds.findIndex((id) => media(id)?.path === playingPath) : -1;
    if (pl && at >= 0) {
      music.order = playOrder(pl.trackIds.length, at, pl.shuffle);
      music.pos = 0;
      music.playing = true;
      music.paused = lastStatus.music.paused;
    }
    if (lastStatus.cue.playing && lastStatus.cue.path) {
      cue.playing = true;
      cue.path = lastStatus.cue.path;
      cue.name = trackName(lastStatus.cue.path);
    }
  } catch {
    /* audio engine not available: the tab still works once it is */
  }
  renderAudio();
}

/** Wires this module's controls. Called once from main.ts. */
export function initAudio(): void {
  try {
    music.playlistId = localStorage.getItem(MUSIC_KEY) ?? "";
    const v = localStorage.getItem(VOLUME_KEY);
    if (v) $<HTMLInputElement>("mu-vol").value = v;
  } catch {
    /* defaults */
  }
  $("mu-playlist").addEventListener("change", (e) => {
    selectPlaylist((e.target as HTMLSelectElement).value);
    renderAudio();
  });
  $("mu-new").addEventListener("click", () => {
    const name = lib.musicPlaylists.length ? `Music ${lib.musicPlaylists.length + 1}` : "Walk-in";
    const pl: MusicPlaylist = { id: uid(), name, trackIds: [], shuffle: false, loop: true, fadeMs: 3000 };
    lib.musicPlaylists.push(pl);
    selectPlaylist(pl.id);
    persist();
    renderAudio();
    startRename();
  });
  const nameInput = $<HTMLInputElement>("mu-name");
  const startRename = () => {
    const pl = playlist();
    if (!pl) return;
    nameInput.value = pl.name;
    nameInput.hidden = false;
    $("mu-playlist").hidden = true;
    nameInput.select();
  };
  const finishRename = (save: boolean) => {
    if (nameInput.hidden) return;
    const pl = playlist();
    if (save && pl) {
      pl.name = nameInput.value.trim() || pl.name;
      persist();
    }
    nameInput.hidden = true;
    $("mu-playlist").hidden = false;
    renderAudio();
  };
  $("mu-rename").addEventListener("click", startRename);
  nameInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") finishRename(true);
    else if (e.key === "Escape") finishRename(false);
  });
  nameInput.addEventListener("blur", () => finishRename(true));
  $("mu-del").addEventListener("click", async () => {
    const pl = playlist();
    if (!pl) return;
    const yes = await ask(`Delete the music playlist “${pl.name}”? The audio files stay in Media.`, { title: "Sanctuary Deck", kind: "warning" });
    if (!yes) return;
    if (music.playing) musicStop();
    lib.musicPlaylists = lib.musicPlaylists.filter((p) => p.id !== pl.id);
    music.playlistId = lib.musicPlaylists[0]?.id ?? "";
    persist();
    renderAudio();
  });
  $("mu-play").addEventListener("click", togglePlay);
  $("mu-stop").addEventListener("click", musicStop);
  $("mu-next").addEventListener("click", () => void musicStep(1));
  $("mu-prev").addEventListener("click", () => void musicStep(-1));
  $("mu-vol").addEventListener("input", () => {
    const v = $<HTMLInputElement>("mu-vol").value;
    try {
      localStorage.setItem(VOLUME_KEY, v);
    } catch {
      /* session only */
    }
    void invoke("audio_control", { channel: "music", action: "volume", volume: Number(v) / 100 }).catch(() => undefined);
  });
  $("mu-shuffle").addEventListener("click", () => updatePlaylist({ shuffle: !playlist()?.shuffle }));
  $("mu-loop").addEventListener("click", () => updatePlaylist({ loop: !playlist()?.loop }));
  $("mu-fade").addEventListener("change", () => updatePlaylist({ fadeMs: Math.max(0, Math.min(30, Number($<HTMLInputElement>("mu-fade").value) || 0)) * 1000 }));
  $("mu-add").addEventListener("click", () => void addTracks());
  delegate($("mu-tracks"), "click", (act, el, ev) => {
    const pl = playlist();
    const i = Number(el.dataset.i);
    if (!pl) return;
    if (act === "track-del") {
      ev.stopPropagation();
      const current = music.playing ? music.order[music.pos] : -1;
      const r = removeTrack(pl.trackIds, i, current);
      pl.trackIds = r.trackIds;
      persist();
      if (music.playing) {
        if (r.current < 0) musicStop();
        else {
          music.order = playOrder(pl.trackIds.length, r.current, false);
          music.pos = 0;
        }
      }
      renderAudio();
    } else if (act === "track") void musicPlay(undefined, i);
  });
  $("cue-stop").addEventListener("click", () => stopCue());
  void listen<{ channel: string; path: string }>("audio-ended", (e) => {
    if (e.payload.channel === "music") onMusicEnded();
    else if (cue.path === e.payload.path) {
      cue.playing = false;
      cue.path = "";
      renderCue();
    }
  });
  void listen<string>("audio-device-lost", (e) => toast(`${e.payload} isn't available. Audio moved to the system default.`));
  window.setInterval(() => void poll(), 500);
  void restore();
}
