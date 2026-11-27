// ---------------------------------------------------------------- media layer

// A picture or video playing under the slides, like ProPresenter's media layer: lyrics go on top
// of it, and moving through slides leaves it playing. A video's sound plays on the "media" audio
// channel (the device chosen in Preferences ▸ Audio), started at the same moment as the pictures.
// The operator owns the clock (MediaClock): every window seeks its own copy of the video to match.
import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { clockPosition } from "../shared/render";
import type { MediaItem, MediaView } from "../shared/types";
import { push } from "./frame";

/** Remembered positions of videos taken off part-way, so they can carry on from there. */
const POS_KEY = "stagecast.mediaPos";

export const mediaLayer: { view: MediaView | null; name: string; duration: number; itemId: string } = {
  view: null,
  name: "",
  duration: 0,
  itemId: "",
};

function positions(): Record<string, number> {
  try {
    const raw = JSON.parse(localStorage.getItem(POS_KEY) ?? "{}") as unknown;
    return raw && typeof raw === "object" ? (raw as Record<string, number>) : {};
  } catch {
    return {};
  }
}

function savePosition(path: string, sec: number | null): void {
  try {
    const all = positions();
    if (sec === null) delete all[path];
    else all[path] = sec;
    localStorage.setItem(POS_KEY, JSON.stringify(all));
  } catch {
    /* storage unavailable: positions are only kept for this session */
  }
}

/** Where the media layer's video is now, in seconds (0 for a picture or until its length is known). */
export function mediaPosition(): number {
  const v = mediaLayer.view;
  if (!v || v.kind !== "video") return 0;
  return clockPosition(v, mediaLayer.duration) ?? 0;
}

/** Keeps the place of a video taken off part-way; one that played (nearly) to the end starts over next time. */
function rememberPosition(): void {
  const v = mediaLayer.view;
  if (v?.kind !== "video" || !mediaLayer.duration) return;
  const at = mediaPosition();
  savePosition(v.path, at > 1 && at < mediaLayer.duration - 2 ? at : null);
}

/** Reads a video's length with a hidden element (the outputs each load their own copy). */
function probeDuration(path: string): void {
  const v = document.createElement("video");
  v.preload = "metadata";
  v.muted = true;
  v.src = convertFileSrc(path);
  v.addEventListener(
    "loadedmetadata",
    () => {
      if (mediaLayer.view?.path === path && Number.isFinite(v.duration)) mediaLayer.duration = v.duration;
      v.removeAttribute("src");
      v.load();
    },
    { once: true },
  );
}

const stopSound = (fadeMs: number): void => {
  void invoke("audio_control", { channel: "media", action: "stop", fadeMs }).catch(() => undefined);
};

/** Where the sound was last started or checked, so a looping video's wrap back to the start is seen. */
let soundAt = { path: "", pos: 0 };

/** Starts the video's sound at `at` seconds, then restarts the pictures' clock at that moment. */
function startSound(at: number): void {
  const v = mediaLayer.view;
  if (v?.kind !== "video") return;
  soundAt = { path: v.path, pos: at };
  const path = v.path;
  void invoke("audio_play", { channel: "media", path, volume: 1, looped: !!v.loop, fadeInMs: 0, startMs: Math.round(at * 1000) })
    .then(() => {
      const now = mediaLayer.view;
      if (now?.path !== path || now.pausedAt !== undefined) return;
      now.start = Date.now() - at * 1000;
      push();
    })
    // A video with no sound track (or a format the engine can't read) just plays silently.
    .catch(() => undefined);
}

/**
 * Puts a picture or video on the media layer. A video carries on from where it was last taken off,
 * unless `fromStart`.
 */
export function showMedia(item: Pick<MediaItem, "id" | "kind" | "path" | "name" | "once">, fromStart = false): void {
  if (item.kind === "audio") return;
  const same = mediaLayer.view?.path === item.path;
  if (same && !fromStart && mediaLayer.view?.pausedAt === undefined) return;
  rememberPosition();
  mediaLayer.name = item.name;
  mediaLayer.itemId = item.id;
  if (item.kind === "image") {
    stopSound(300);
    mediaLayer.view = { kind: "image", path: item.path };
    mediaLayer.duration = 0;
    push();
    return;
  }
  const at = fromStart ? 0 : (positions()[item.path] ?? 0);
  if (!same) {
    mediaLayer.duration = 0;
    probeDuration(item.path);
  }
  mediaLayer.view = { kind: "video", path: item.path, loop: !item.once, start: Date.now() - at * 1000 };
  push();
  startSound(at);
}

/** Puts a camera or capture card on the media layer, live, under the slides. */
/** Shows a live input on the media layer: a camera, a screen/window/NDI feed, a web page or a colour. */
export function showLive(kind: "camera" | "feed" | "web" | "color", path: string, label: string): void {
  if (mediaLayer.view?.kind === kind && mediaLayer.view.path === path) return;
  rememberPosition();
  stopSound(300);
  mediaLayer.name = label;
  mediaLayer.itemId = "";
  mediaLayer.duration = 0;
  mediaLayer.view = { kind, path, label };
  push();
}

export function showCamera(deviceId: string, label: string): void {
  showLive("camera", deviceId, label);
}

/** Takes the media layer off (fading out), remembering a video's place. */
export function clearMedia(): void {
  if (!mediaLayer.view) return;
  rememberPosition();
  stopSound(300);
  mediaLayer.view = null;
  mediaLayer.name = "";
  mediaLayer.itemId = "";
  mediaLayer.duration = 0;
  push();
}

export function pauseMedia(): void {
  const v = mediaLayer.view;
  if (v?.kind !== "video" || v.pausedAt !== undefined) return;
  v.pausedAt = mediaPosition();
  stopSound(80);
  push();
}

export function playMedia(): void {
  const v = mediaLayer.view;
  if (v?.kind !== "video" || v.pausedAt === undefined) return;
  // At the end of a video that plays once, Play starts it again.
  const at = !v.loop && mediaLayer.duration && v.pausedAt >= mediaLayer.duration - 0.1 ? 0 : v.pausedAt;
  v.pausedAt = undefined;
  v.start = Date.now() - at * 1000;
  push();
  startSound(at);
}

/** Jumps the video to `sec` seconds (staying paused if it was). */
export function seekMedia(sec: number): void {
  const v = mediaLayer.view;
  if (v?.kind !== "video") return;
  const at = Math.max(0, mediaLayer.duration ? Math.min(sec, mediaLayer.duration) : sec);
  if (v.pausedAt !== undefined) {
    v.pausedAt = at;
    push();
    return;
  }
  v.start = Date.now() - at * 1000;
  push();
  startSound(at);
}

export function setMediaLoop(loop: boolean): void {
  const v = mediaLayer.view;
  if (v?.kind !== "video") return;
  const at = mediaPosition();
  v.loop = loop;
  if (v.pausedAt === undefined) {
    v.start = Date.now() - at * 1000;
    startSound(at);
  }
  push();
}

/** A copy for the frame (the outputs get a snapshot, not the live object). */
export function mediaFrame(): MediaView | null {
  return mediaLayer.view ? { ...mediaLayer.view } : null;
}

/** A video that plays once stops on its last frame; its place is forgotten so it starts over next time. */
function watchEnd(): void {
  const v = mediaLayer.view;
  if (v?.kind !== "video" || v.loop || v.pausedAt !== undefined || !mediaLayer.duration) return;
  if (mediaPosition() >= mediaLayer.duration) {
    v.pausedAt = mediaLayer.duration;
    savePosition(v.path, null);
    push();
  }
}

/**
 * A looping video starts its sound again each time the pictures go back to the start, so the two
 * stay together however the sound track's length differs or a scrub landed slightly off.
 */
function watchLoop(): void {
  const v = mediaLayer.view;
  if (v?.kind !== "video" || !v.loop || v.pausedAt !== undefined || !mediaLayer.duration) return;
  const pos = mediaPosition();
  const wrapped = soundAt.path === v.path && pos + 0.5 < soundAt.pos;
  soundAt = { path: v.path, pos };
  if (wrapped) startSound(pos);
}

/** Wires this module. Called once from main.ts. */
export function initMediaLayer(): void {
  window.setInterval(() => {
    watchEnd();
    watchLoop();
  }, 250);
}
