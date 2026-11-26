import { invoke } from "@tauri-apps/api/core";
import { newCountdown } from "./countdown";
import { cleanMacros } from "./macros";
import { DEFAULT_PRESETS, DEFAULT_THEME, SECTION_COLORS, type Background, type Countdown, type Macro, type MediaItem, type MusicPlaylist, type Overlay, type PlaylistItem, type Service, type Slide, type SlideMedia, type Song, type TextPreset, type Theme } from "./types";

const KEY = "stagecast.v1";

export interface Library {
  songs: Song[];
  /** The running order on show: always the `items` array of the chosen service (see operator/services.ts). */
  playlist: PlaylistItem[];
  services: Service[];
  media: MediaItem[];
  theme: Theme;
  presets: TextPreset[];
  /** Timers panel countdowns. They keep running across restarts, since they count to a fixed time. */
  countdowns: Countdown[];
  musicPlaylists: MusicPlaylist[];
  overlays: Overlay[];
  macros: Macro[];
}

const freshPresets = (): TextPreset[] => JSON.parse(JSON.stringify(DEFAULT_PRESETS)) as TextPreset[];

export const uid = (): string => crypto.randomUUID();

/**
 * Turns pasted lyrics into slides. Blocks are separated by blank lines; a first
 * line like `[Verse 1]` becomes the slide label instead of slide text.
 */
export function parseLyrics(raw: string): Slide[] {
  const blocks = raw
    .replace(/\r\n/g, "\n")
    .split(/\n\s*\n/)
    .map((b) => b.trim())
    .filter(Boolean);

  // A slide without its own [label] continues the previous section ("Verse 1" stays "Verse 1").
  let section: string | null = null;
  return blocks.map((block, i) => {
    const lines = block.split("\n");
    const m = lines[0].match(/^\[(.+)\]$/);
    if (m) section = m[1].trim();
    const label = section ?? `Slide ${i + 1}`;
    const text = (m ? lines.slice(1) : lines).join("\n").trim();
    return { id: uid(), label, text };
  });
}

/**
 * Regroups lyrics so each slide holds at most `perSlide` lines. A `[Section]` tag stays on the
 * first slide of its section; the extra slides continue it.
 */
export function reflowLyrics(raw: string, perSlide: number): string {
  const n = Math.max(1, Math.floor(perSlide) || 1);
  const out: string[] = [];
  const blocks = raw
    .replace(/\r\n/g, "\n")
    .split(/\n\s*\n/)
    .map((b) => b.trim())
    .filter(Boolean);
  for (const block of blocks) {
    const lines = block.split("\n");
    const tag = /^\[(.+)\]$/.test(lines[0].trim()) ? lines.shift()!.trim() : null;
    const body = lines.map((l) => l.trim()).filter(Boolean);
    if (!body.length) {
      if (tag) out.push(tag);
      continue;
    }
    for (let i = 0; i < body.length; i += n) {
      const chunk = body.slice(i, i + n).join("\n");
      out.push(i === 0 && tag ? `${tag}\n${chunk}` : chunk);
    }
  }
  return out.join("\n\n");
}

/** A short title for pasted text: its first non-empty line that isn't a `[Section]` tag. */
export function titleFromText(raw: string, fallback = "Untitled"): string {
  for (const line of raw.replace(/\r\n/g, "\n").split("\n")) {
    const t = line.trim();
    if (t && !/^\[.+\]$/.test(t)) return t.length > 60 ? `${t.slice(0, 57)}…` : t;
  }
  return fallback;
}

export function slidesToLyrics(slides: Slide[]): string {
  return slides.map((s) => `[${s.label}]\n${s.text}`).join("\n\n");
}

function seed(): Library {
  const grace: Song = {
    id: uid(),
    title: "Amazing Grace",
    author: "John Newton (public domain)",
    slides: parseLyrics(
      [
        "[Verse 1]\nAmazing grace! How sweet the sound\nThat saved a wretch like me!",
        "I once was lost, but now am found;\nWas blind, but now I see.",
        "[Verse 2]\n'Twas grace that taught my heart to fear,\nAnd grace my fears relieved;",
        "How precious did that grace appear\nThe hour I first believed.",
      ].join("\n\n"),
    ),
    bg: { kind: "color", value: "#0b1d3a" },
  };
  const welcome: Song = {
    id: uid(),
    title: "Welcome",
    author: "",
    slides: parseLyrics("[Title]\nWelcome\n\n[Info]\nPlease silence your phones"),
    bg: { kind: "color", value: "#1b1b1b" },
  };
  const items: PlaylistItem[] = [
    { id: uid(), header: { title: "Pre-service", color: SECTION_COLORS[0] } },
    { id: uid(), songId: welcome.id },
    { id: uid(), header: { title: "Worship set", color: SECTION_COLORS[1] } },
    { id: uid(), songId: grace.id },
  ];
  return {
    songs: [grace, welcome],
    playlist: items,
    services: [{ id: uid(), name: "Service", items, updatedAt: Date.now() }],
    media: [],
    theme: { ...DEFAULT_THEME },
    presets: freshPresets(),
    countdowns: [newCountdown(uid())],
    musicPlaylists: [],
    overlays: [],
    macros: [],
  };
}

/** Fills in defaults for anything an older save lacks. Returns null if it isn't a library at all. */
export function normalizeLibrary(parsed: Partial<Library>): Library | null {
  if (!Array.isArray(parsed.songs) || (!Array.isArray(parsed.playlist) && !Array.isArray(parsed.services))) return null;
  // Older saves used solid black where there was no background. Black and transparent look the same
  // on window outputs, and transparent keeps NDI see-through, so plain black becomes transparent.
  const plainBlack = (bg: Background | undefined): boolean => bg?.kind === "color" && /^#0{6}$/.test(bg.value);
  for (const song of parsed.songs) {
    if (plainBlack(song.bg)) song.bg = { kind: "transparent" };
    for (const slide of song.slides) if (plainBlack(slide.bg)) slide.bg = { kind: "transparent" };
  }
  // Older saves labelled continuation slides "Slide N"; fold them into the previous section.
  for (const song of parsed.songs) {
    if (song.kind && song.kind !== "song") continue;
    song.slides.forEach((slide, i) => {
      const prev = song.slides[i - 1];
      if (prev && /^Slide \d+$/.test(slide.label) && !/^Slide \d+$/.test(prev.label)) slide.label = prev.label;
    });
  }
  // Older saves have one playlist; it becomes the first service.
  const services: Service[] =
    Array.isArray(parsed.services) && parsed.services.length
      ? parsed.services.map((s) => ({ ...s, items: Array.isArray(s.items) ? s.items : [] }))
      : [{ id: uid(), name: "Service", items: parsed.playlist ?? [], updatedAt: Date.now() }];
  const out: Library = {
    songs: parsed.songs,
    playlist: services[0].items,
    services,
    media: Array.isArray(parsed.media) ? parsed.media : [],
    theme: { ...DEFAULT_THEME, ...(parsed.theme ?? {}) },
    // Older saves have no presets; newer fields get their defaults.
    presets: Array.isArray(parsed.presets)
      ? parsed.presets.map((p) => ({ ...p, style: { ...DEFAULT_THEME, ...p.style } }))
      : freshPresets(),
    countdowns: Array.isArray(parsed.countdowns) ? parsed.countdowns : [newCountdown(uid())],
    musicPlaylists: Array.isArray(parsed.musicPlaylists) ? parsed.musicPlaylists : [],
    overlays: Array.isArray(parsed.overlays) ? parsed.overlays : [],
    macros: Array.isArray(parsed.macros) ? parsed.macros : [],
  };
  out.macros = cleanMacros(out.macros, out);
  return out;
}

function parseSaved(json: string): Library | null {
  try {
    return normalizeLibrary(JSON.parse(json) as Partial<Library>);
  } catch {
    return null;
  }
}

/** The library as older versions kept it, in the WebView's localStorage. Left in place as an extra backup. */
function readLegacy(): Library | null {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? parseSaved(raw) : null;
  } catch {
    return null;
  }
}

// Saves run one at a time; changes made meanwhile are saved once the current save finishes.
// `seq` lets the backend ignore an older save that arrives late.
let seq = 0;
let saving = false;
let pending: Library | null = null;
/** Set when the library couldn't be read, so a damaged file is never overwritten with a blank one. */
let savingDisabled = false;
let onError: ((err: unknown) => void) | null = null;

/** Called when a save fails (disk full, no permission…). */
export function onSaveError(cb: (err: unknown) => void): void {
  onError = cb;
}

/** Loads the library from disk, moving an older localStorage library over on first run. */
export async function loadLibrary(): Promise<{ lib: Library; notice?: string }> {
  let loaded: { json: string; recoveredFrom?: string | null } | null;
  try {
    loaded = await invoke<{ json: string; recoveredFrom?: string | null } | null>("load_library");
  } catch (err) {
    console.warn("Could not read saved library", err);
    savingDisabled = true;
    return { lib: seed(), notice: `Could not open your library (${String(err)}). Changes will not be saved until this is fixed.` };
  }
  if (loaded) {
    const lib = parseSaved(loaded.json);
    if (!lib) {
      savingDisabled = true;
      return { lib: seed(), notice: "The library file isn't a Sanctuary Deck library. Changes will not be saved until this is fixed." };
    }
    return { lib, notice: loaded.recoveredFrom ? `Your library was damaged; recovered it from backup ${loaded.recoveredFrom}` : undefined };
  }
  const legacy = readLegacy();
  if (legacy) {
    saveLibrary(legacy);
    return { lib: legacy, notice: "Moved your library to a file on disk" };
  }
  const fresh = seed();
  saveLibrary(fresh);
  return { lib: fresh };
}

export function saveLibrary(lib: Library): void {
  if (savingDisabled) return;
  if (saving) {
    pending = lib;
    return;
  }
  saving = true;
  // Serialised now, not when queued, so the save carries the latest changes.
  invoke("save_library", { json: JSON.stringify(lib), seq: ++seq })
    .catch((err: unknown) => {
      console.warn("Could not save library", err);
      onError?.(err);
    })
    .finally(() => {
      saving = false;
      const next = pending;
      pending = null;
      if (next) saveLibrary(next);
    });
}

/**
 * The media cue in force on slide `i`: the nearest slide at or before it that has one, so a
 * picture dropped on slide 1 stays behind slides 2, 3… until a slide brings its own.
 */
export function mediaCueAt(song: { slides: readonly Slide[] }, i: number): { cue: SlideMedia; from: number } | null {
  for (let k = Math.min(i, song.slides.length - 1); k >= 0; k--) {
    const cue = song.slides[k].media;
    if (cue) return { cue, from: k };
  }
  return null;
}
