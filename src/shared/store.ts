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
  /** Song folders, kept even while empty; a song's `folder` names one. */
  songFolders: string[];
}

const freshPresets = (): TextPreset[] => JSON.parse(JSON.stringify(DEFAULT_PRESETS)) as TextPreset[];

export const uid = (): string => crypto.randomUUID();

// Section names lyrics use, and how they're shown. Indonesian too (Reff, Bait, Ayat).
const SECTION_NAMES: [RegExp, string][] = [
  [/^pre[\s-]?chorus$/, "Pre-Chorus"],
  [/^chorus$/, "Chorus"],
  [/^verse$/, "Verse"],
  [/^bridge$/, "Bridge"],
  [/^intro$/, "Intro"],
  [/^outro$/, "Outro"],
  [/^tag$/, "Tag"],
  [/^ending$/, "Ending"],
  [/^refrain$/, "Refrain"],
  [/^re(?:ff?|f)$/, "Reff"],
  [/^interlude$/, "Interlude"],
  [/^instrumental$/, "Instrumental"],
  [/^coda$/, "Coda"],
  [/^bait$/, "Bait"],
  [/^ayat$/, "Ayat"],
  [/^pre[\s-]?reff?$/, "Pre-Reff"],
];

/**
 * A section heading on a line of its own, if this is one: "[Verse 1]" (any name in brackets), or
 * a known section name without brackets, "chorus", "Verse 2:", "(Bridge)", "REFF", "Verse II".
 */
export function sectionLabel(line: string): string | null {
  const t = line.trim();
  const bracketed = t.match(/^\[(.+)\]$/);
  if (bracketed) return bracketed[1].trim() || null;
  const m = t
    .replace(/^\((.*)\)$/, "$1")
    .replace(/[:.]\s*$/, "")
    .trim()
    .match(/^([a-z][a-z\s-]*?)\s*(\d+|[ivx]{1,4})?\s*(?:\(?\s*(?:x\s*\d+|\d+\s*x)\s*\)?)?$/i);
  if (!m) return null;
  const word = m[1].trim().toLowerCase();
  const name = SECTION_NAMES.find(([re]) => re.test(word))?.[1];
  if (!name) return null;
  const num = m[2] ? (/^\d+$/.test(m[2]) ? String(Number(m[2])) : m[2].toUpperCase()) : "";
  return num ? `${name} ${num}` : name;
}

const blocksOf = (raw: string): string[] =>
  raw
    .replace(/\r\n?/g, "\n")
    .split(/\n\s*\n/)
    .map((b) => b.trim())
    .filter(Boolean);

/**
 * Turns pasted lyrics into slides. Blocks are separated by blank lines; a first line that names a
 * section ("[Verse 1]", or just "chorus" / "Verse 2") becomes the slide label instead of slide text.
 * A heading on its own (a blank line after it) labels the slides that follow.
 */
export function parseLyrics(raw: string): Slide[] {
  // A slide without its own heading continues the previous section ("Verse 1" stays "Verse 1").
  let section: string | null = null;
  const slides: Slide[] = [];
  for (const block of blocksOf(raw)) {
    const lines = block.split("\n");
    const label = sectionLabel(lines[0]);
    if (label) section = label;
    const text = (label ? lines.slice(1) : lines).join("\n").trim();
    if (!text) continue;
    slides.push({ id: uid(), label: section ?? `Slide ${slides.length + 1}`, text });
  }
  return slides;
}

/**
 * Regroups lyrics so each slide holds at most `perSlide` lines. A section heading stays on the
 * first slide of its section (written as `[Name]`); the extra slides continue it.
 */
export function reflowLyrics(raw: string, perSlide: number): string {
  const n = Math.max(1, Math.floor(perSlide) || 1);
  const out: string[] = [];
  let pending: string | null = null;
  for (const block of blocksOf(raw)) {
    const lines = block.split("\n");
    const label = sectionLabel(lines[0]);
    if (label) lines.shift();
    const tag: string | null = label ? `[${label}]` : pending;
    pending = null;
    const body = lines.map((l) => l.trim()).filter(Boolean);
    if (!body.length) {
      // A heading on its own: it labels the next block.
      pending = tag;
      continue;
    }
    for (let i = 0; i < body.length; i += n) {
      const chunk = body.slice(i, i + n).join("\n");
      out.push(i === 0 && tag ? `${tag}\n${chunk}` : chunk);
    }
  }
  if (pending) out.push(pending);
  return out.join("\n\n");
}

/** A short title for pasted text: its first non-empty line that isn't a section heading. */
export function titleFromText(raw: string, fallback = "Untitled"): string {
  for (const line of raw.replace(/\r\n?/g, "\n").split("\n")) {
    const t = line.trim();
    if (t && !sectionLabel(t)) return t.length > 60 ? `${t.slice(0, 57)}…` : t;
  }
  return fallback;
}

/** Letters and numbers only, numbers without leading zeros: "KJ 001 Haleluya," ≈ "kj 1 haleluya". */
const titleKey = (s: string): string =>
  s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .replace(/\b0+(\d)/g, "$1")
    .trim();

/**
 * Drops a first line that only repeats the song's title (a lyrics file often starts with it), so it
 * doesn't become slide 1. Only when it stands alone, before a blank line.
 */
export function dropTitleLine(raw: string, title: string): string {
  const text = raw.replace(/\r\n?/g, "\n").replace(/^\s+/, "");
  const m = text.match(/^([^\n]*)\n\s*\n/);
  if (!m || !title.trim()) return raw;
  return titleKey(m[1]) && titleKey(m[1]) === titleKey(title) ? text.slice(m[0].length) : raw;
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
    songFolders: [],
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
    songFolders: Array.isArray(parsed.songFolders) ? parsed.songFolders.filter((f): f is string => typeof f === "string" && !!f.trim()) : [],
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
 * The media cue in force on slide `i`: the nearest slide at or before it that has one, so media
 * dropped on slide 1 stays behind slides 2, 3… until a slide brings its own.
 */
export function mediaCueAt(song: { slides: readonly Slide[] }, i: number): { cue: SlideMedia; from: number } | null {
  for (let k = Math.min(i, song.slides.length - 1); k >= 0; k--) {
    const cue = song.slides[k].media;
    if (cue) return { cue, from: k };
  }
  return null;
}

// Song folders nest: a folder is a path of names joined by "/" ("Hymns/Christmas").
export const FOLDER_SEP = "/";
export const folderParent = (path: string): string => (path.includes(FOLDER_SEP) ? path.slice(0, path.lastIndexOf(FOLDER_SEP)) : "");
export const folderLeaf = (path: string): string => path.slice(path.lastIndexOf(FOLDER_SEP) + 1);
export const folderDepth = (path: string): number => path.split(FOLDER_SEP).length - 1;
export const joinFolder = (parent: string, name: string): string => (parent ? `${parent}${FOLDER_SEP}${name}` : name);
/** True for the folder itself and everything inside it. */
export const inFolder = (path: string | undefined, folder: string): boolean => !!path && (path === folder || path.startsWith(folder + FOLDER_SEP));
/** One folder's name as typed: no "/" (that separates folders), trimmed, not too long. */
export const cleanFolderName = (name: string): string => name.replace(/\//g, "-").replace(/\s+/g, " ").trim().slice(0, 60);
/** A folder path for people: "Hymns › Christmas". */
export const folderTitle = (path: string): string => path.split(FOLDER_SEP).join(" › ");
/** Where `path` ends up when the folder `from` moves to `to` (unchanged when it isn't inside `from`). */
export const movedPath = (path: string, from: string, to: string): string => (inFolder(path, from) ? to + path.slice(from.length) : path);

/** Every song folder in tree order (each followed by its subfolders, A–Z): the kept ones, any a song names, and their parents. */
export function songFolderNames(lib: Pick<Library, "songs" | "songFolders">): string[] {
  const names = new Set<string>();
  const add = (raw: string | undefined): void => {
    const path = (raw ?? "")
      .split(FOLDER_SEP)
      .map((p) => p.trim())
      .filter(Boolean)
      .join(FOLDER_SEP);
    for (let p = path; p; p = folderParent(p)) names.add(p);
  };
  lib.songFolders.forEach(add);
  for (const s of lib.songs) if (!s.kind || s.kind === "song") add(s.folder);
  const cmp = (a: string, b: string): number => a.localeCompare(b, undefined, { sensitivity: "base", numeric: true });
  return [...names].sort((a, b) => {
    const pa = a.split(FOLDER_SEP);
    const pb = b.split(FOLDER_SEP);
    for (let i = 0; i < Math.min(pa.length, pb.length); i++) {
      const c = cmp(pa[i], pb[i]);
      if (c) return c;
    }
    return pa.length - pb.length;
  });
}

/** A folder name not used yet: "New Folder", "New Folder 2"… (case doesn't make a name new). */
export function freeFolderName(base: string, taken: string[]): string {
  const used = new Set(taken.map((t) => t.toLowerCase()));
  const clean = base.trim().slice(0, 60) || "New Folder";
  if (!used.has(clean.toLowerCase())) return clean;
  let n = 2;
  while (used.has(`${clean} ${n}`.toLowerCase())) n++;
  return `${clean} ${n}`;
}
