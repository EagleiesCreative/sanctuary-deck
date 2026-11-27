// ---------------------------------------------------------------- video inputs

// The named video inputs set up in Preferences ▸ Inputs ("Stage camera" on the USB capture card,
// "Pastor cam"…). Devices differ per computer, so the list lives in this computer's storage, not
// in the shared library. Each input remembers its device's id and name: the id is what the system
// uses, the name finds the device again when the id changes (a capture card moved to another port).
import type { CameraInfo } from "./camera";

/**
 * What an input shows. Cameras and capture cards open in each window; screens, windows and NDI
 * sources are captured once by the app and served to every window (src-tauri/src/feeds.rs); web
 * pages and colours are drawn by each window itself.
 */
export type InputKind = "camera" | "screen" | "window" | "ndi" | "web" | "color";

export const INPUT_KINDS: { id: InputKind; name: string }[] = [
  { id: "camera", name: "Cameras & Capture" },
  { id: "screen", name: "Screens" },
  { id: "window", name: "Windows" },
  { id: "ndi", name: "NDI" },
  { id: "web", name: "Web Page" },
  { id: "color", name: "Colour & Patterns" },
];

export interface VideoInput {
  id: string;
  name: string;
  /** Missing on inputs saved before there were other kinds: those are cameras. */
  kind?: InputKind;
  /**
   * What to show: a camera's system id; a screen's or window's capture id ("screen:1",
   * "window:4021"); the NDI source's name; the web page's address; the colour or pattern
   * ("#1e3a8a", "pattern:bars"). Empty = none chosen yet.
   */
  deviceId: string;
  /** A name that finds it again when the id changes: the device's, the screen's, "App — Title" for a window. */
  deviceLabel: string;
}

export const kindOf = (i: VideoInput): InputKind => i.kind ?? "camera";

export const INPUTS_STORAGE = "stagecast.videoInputs";
/** Sent when the list changes, so every window shows the same inputs. */
export const INPUTS_EVENT = "video-inputs";

export function loadInputs(): VideoInput[] {
  try {
    const raw = JSON.parse(localStorage.getItem(INPUTS_STORAGE) ?? "[]") as unknown;
    if (!Array.isArray(raw)) return [];
    return raw
      .filter((x): x is VideoInput => !!x && typeof x === "object" && typeof (x as VideoInput).id === "string")
      .map((x) => ({
        id: x.id,
        name: String(x.name || "Input"),
        ...(x.kind && x.kind !== "camera" && INPUT_KINDS.some((k) => k.id === x.kind) ? { kind: x.kind } : {}),
        deviceId: String(x.deviceId ?? ""),
        deviceLabel: String(x.deviceLabel ?? ""),
      }));
  } catch {
    return [];
  }
}

export function saveInputs(list: VideoInput[]): void {
  try {
    localStorage.setItem(INPUTS_STORAGE, JSON.stringify(list));
  } catch {
    /* storage unavailable: the list lasts until restart */
  }
}

/**
 * Saves an edit of part of the list (`edited`: the entries `inPart` selects) back into the whole
 * list, keeping every other entry and the order: changed entries stay where they were, removed ones
 * go, new ones are added at the end.
 */
export function mergeInputs(all: VideoInput[], edited: VideoInput[], inPart: (i: VideoInput) => boolean): VideoInput[] {
  const byId = new Map(edited.map((i) => [i.id, i]));
  const kept = all.flatMap((i) => (!inPart(i) ? [i] : byId.has(i.id) ? [byId.get(i.id)!] : []));
  const known = new Set(all.map((i) => i.id));
  return [...kept, ...edited.filter((i) => !known.has(i.id))];
}

/** "Input 1", "Input 2"… whichever number is free. */
export function nextInputName(list: VideoInput[]): string {
  const names = new Set(list.map((i) => i.name));
  let n = list.length + 1;
  while (names.has(`Input ${n}`)) n++;
  return `Input ${n}`;
}

/** The device an input means on this computer now: by id, else by name; undefined when it isn't plugged in. */
export function deviceFor(input: VideoInput, cams: CameraInfo[]): CameraInfo | undefined {
  if (!input.deviceId && !input.deviceLabel) return undefined;
  return cams.find((c) => c.deviceId === input.deviceId) ?? (input.deviceLabel ? cams.find((c) => c.label === input.deviceLabel) : undefined);
}

/** A screen, window or NDI source the app can capture (from the `capture_sources` command). */
export interface FeedSource {
  /** "screen:1", "window:4021", "ndi:STUDIO (vMix - Output 1)". */
  id: string;
  /** What a person recognises: the screen's name, "App — Title", the NDI name. */
  label: string;
}

/** The capture source an input means now: by id, else by its remembered name. */
export function feedFor(input: VideoInput, sources: FeedSource[]): FeedSource | undefined {
  if (!input.deviceId && !input.deviceLabel) return undefined;
  return sources.find((s) => s.id === input.deviceId) ?? (input.deviceLabel ? sources.find((s) => s.label === input.deviceLabel) : undefined);
}

/** Test patterns offered with colours; stored as "pattern:<id>". */
export const PATTERNS: { id: string; name: string }[] = [
  { id: "bars", name: "Colour Bars" },
  { id: "grid", name: "Grid" },
  { id: "black", name: "Black" },
  { id: "white", name: "White" },
];

/** CSS for a colour input's value: a colour, or one of the test patterns. */
export function colorCss(value: string): string {
  switch (value) {
    case "pattern:bars":
      return "linear-gradient(90deg,#c0c0c0 0 14.28%,#c0c000 0 28.57%,#00c0c0 0 42.85%,#00c000 0 57.14%,#c000c0 0 71.42%,#c00000 0 85.71%,#0000c0 0)";
    case "pattern:grid":
      return "repeating-linear-gradient(0deg,#fff 0 2px,transparent 2px 10%),repeating-linear-gradient(90deg,#fff 0 2px,transparent 2px 10%),#000";
    case "pattern:black":
      return "#000";
    case "pattern:white":
      return "#fff";
    default:
      return /^#[0-9a-f]{3,8}$|^rgba?\([\d\s.,%]+\)$/i.test(value) ? value : "#000";
  }
}

/** A web page address made safe to show: http(s) only, "example.com" gets https://. */
export function webUrl(raw: string): string | null {
  const t = raw.trim();
  if (!t) return null;
  try {
    const u = new URL(/^[a-z][a-z0-9+.-]*:/i.test(t) ? t : `https://${t}`);
    return u.protocol === "http:" || u.protocol === "https:" ? u.href : null;
  } catch {
    return null;
  }
}

/**
 * A video site's own player for a link to one of its videos: YouTube (watch, youtu.be, shorts,
 * live, playlists) and Vimeo. Their normal pages refuse to be shown inside an app; the player is
 * made for it. Plays straight away, loops, without the site's buttons. Null for other pages.
 */
export function videoEmbed(url: string): string | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  const host = u.hostname.replace(/^(www|m|music)\./, "");
  const seconds = (t: string | null): number => {
    if (!t) return 0;
    if (/^\d+$/.test(t)) return Number(t);
    const m = t.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/);
    return m ? Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0) : 0;
  };
  if (host === "youtube.com" || host === "youtu.be" || host === "youtube-nocookie.com") {
    const list = u.searchParams.get("list");
    let id = "";
    if (host === "youtu.be") id = u.pathname.slice(1).split("/")[0];
    else if (u.pathname === "/watch") id = u.searchParams.get("v") ?? "";
    else {
      const m = u.pathname.match(/^\/(?:shorts|live|embed|v)\/([^/?#]+)/);
      id = m?.[1] ?? "";
    }
    id = id.replace(/[^\w-]/g, "");
    if (!id && !list) return null;
    const p = new URLSearchParams({ autoplay: "1", controls: "0", rel: "0", playsinline: "1", modestbranding: "1", iv_load_policy: "3" });
    const start = seconds(u.searchParams.get("t") ?? u.searchParams.get("start"));
    if (start) p.set("start", String(start));
    if (id) {
      p.set("loop", "1");
      // A single video loops by playing itself as a one-video playlist.
      if (list) p.set("list", list);
      else p.set("playlist", id);
      return `https://www.youtube.com/embed/${id}?${p}`;
    }
    p.set("list", list!);
    p.set("loop", "1");
    return `https://www.youtube.com/embed/videoseries?${p}`;
  }
  if (host === "vimeo.com" || host === "player.vimeo.com") {
    const id = u.pathname.match(/(\d{5,})/)?.[1];
    return id ? `https://player.vimeo.com/video/${id}?autoplay=1&loop=1&controls=0&title=0&byline=0&portrait=0` : null;
  }
  return null;
}
