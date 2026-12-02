// Sanctuary Bundles (.snct): songs, a song folder or a playlist, packed with the pictures, videos
// and sounds they use, to carry to another computer. The backend (src-tauri/src/bundle.rs) writes
// and reads the zip; this file decides what goes in (packBundle) and how it joins the library on
// the other side (unpackBundle).

import { asVariables } from "./variables";
import { folderLeaf, folderParent, inFolder, songFolderNames, uid, type Library } from "./store";
import type { Background, MediaItem, PlaylistItem, Song, TextPreset } from "./types";

export const BUNDLE_EXT = "snct";
export const BUNDLE_FORMAT = "sanctuary-bundle";
export const BUNDLE_VERSION = 1;

export type BundleKind = "songs" | "folder" | "playlist";

export interface BundleManifest {
  format: typeof BUNDLE_FORMAT;
  version: number;
  kind: BundleKind;
  /** What it holds, for people: the song, folder or playlist name. */
  title: string;
  /** ISO time it was made. */
  created: string;
  /** Media paths in here are names in the bundle ("media/0001-sunrise.jpg"). */
  songs: Song[];
  /** Folder bundles: the folder and its subfolders, including empty ones. */
  folders: string[];
  /** Text presets the songs use. */
  presets: TextPreset[];
  /** Media library items the playlist's media and audio items come from. */
  media: MediaItem[];
  playlist?: { name: string; date?: string; items: PlaylistItem[]; variables?: Record<string, string> };
}

export type BundleSelection = { kind: "songs"; ids: string[] } | { kind: "folder"; folder: string } | { kind: "playlist"; serviceId: string };

const fileName = (p: string): string => p.split(/[\\/]/).pop() ?? p;

/** Every media file path in a song, each passed through `f` (which may rename it). */
export function mapSongPaths(song: Song, f: (path: string) => string): void {
  const bg = (b: Background | undefined): void => {
    if (b && (b.kind === "image" || b.kind === "video")) b.path = f(b.path);
  };
  bg(song.bg);
  for (const sl of song.slides) {
    bg(sl.bg);
    if (sl.media && sl.media.kind !== "input") sl.media.path = f(sl.media.path);
    if (sl.audio) sl.audio.path = f(sl.audio.path);
    for (const b of sl.boxes ?? []) if (b.path) b.path = f(b.path);
  }
}

/** A name for a file inside the bundle: numbered, so two "logo.png" from different folders stay apart. */
function innerName(n: number, path: string): string {
  const clean = fileName(path)
    .replace(/[\u0000-\u001f/\\:*?"<>|]/g, "-")
    .replace(/^\.+/, "")
    .slice(-120);
  return `media/${String(n).padStart(4, "0")}-${clean || "file"}`;
}

/** The bundle name in a file name: "0007-sunrise.jpg" → "sunrise.jpg". */
export const originalName = (inner: string): string => fileName(inner).replace(/^\d{4}-/, "");

/**
 * Packs the chosen songs, folder or playlist: a manifest whose media paths point into the bundle,
 * and the files to copy in, as (path on this computer, name in the bundle).
 */
export function packBundle(lib: Library, sel: BundleSelection): { manifest: BundleManifest; files: [string, string][] } {
  let songs: Song[] = [];
  let title = "Songs";
  let folders: string[] = [];
  let playlist: BundleManifest["playlist"];
  if (sel.kind === "songs") {
    songs = sel.ids.map((id) => lib.songs.find((s) => s.id === id)).filter((s): s is Song => !!s);
    title = songs.length === 1 ? songs[0].title : `${songs.length} songs`;
  } else if (sel.kind === "folder") {
    // Kept relative to the folder's parent, so the bundle holds "Christmas", not "Hymns/Christmas".
    const parent = folderParent(sel.folder);
    const rel = (p: string): string => (parent ? p.slice(parent.length + 1) : p);
    songs = lib.songs.filter((s) => (!s.kind || s.kind === "song") && inFolder(s.folder, sel.folder));
    folders = songFolderNames(lib)
      .filter((f) => inFolder(f, sel.folder))
      .map(rel);
    songs = songs.map((s) => ({ ...s, folder: rel(s.folder!) }));
    title = folderLeaf(sel.folder);
  } else {
    const svc = lib.services.find((s) => s.id === sel.serviceId);
    if (svc) {
      const ids = new Set(svc.items.map((p) => p.songId).filter(Boolean));
      songs = lib.songs.filter((s) => ids.has(s.id));
      // Macros belong to each computer's own setup, so they stay behind.
      playlist = { name: svc.name, date: svc.date, items: svc.items.map(({ macroId: _m, ...p }) => p), ...(svc.variables ? { variables: { ...svc.variables } } : {}) };
      title = svc.name;
    }
  }
  songs = songs.map((s) => structuredClone(s));
  // Songs exported on their own land at the top of the library on the other side.
  if (sel.kind === "songs") for (const s of songs) delete s.folder;
  if (sel.kind === "playlist") for (const s of songs) if (!s.kind || s.kind === "song") delete s.folder;

  const presetIds = new Set<string>();
  for (const s of songs) {
    if (s.presetId) presetIds.add(s.presetId);
    for (const sl of s.slides) if (sl.presetId) presetIds.add(sl.presetId);
  }
  const mediaIds = new Set<string>();
  for (const s of songs) {
    if (s.mediaId) mediaIds.add(s.mediaId);
    for (const sl of s.slides) if (sl.media?.id) mediaIds.add(sl.media.id);
  }
  const media = lib.media.filter((m) => mediaIds.has(m.id)).map((m) => ({ ...m }));

  const inner = new Map<string, string>();
  const name = (p: string): string => {
    if (!p) return p;
    let n = inner.get(p);
    if (!n) {
      n = innerName(inner.size + 1, p);
      inner.set(p, n);
    }
    return n;
  };
  for (const s of songs) mapSongPaths(s, name);
  for (const m of media) m.path = name(m.path);

  return {
    manifest: {
      format: BUNDLE_FORMAT,
      version: BUNDLE_VERSION,
      kind: sel.kind,
      title,
      created: new Date().toISOString(),
      songs,
      folders,
      presets: lib.presets.filter((p) => presetIds.has(p.id)).map((p) => structuredClone(p)),
      media,
      ...(playlist ? { playlist } : {}),
    },
    files: [...inner].map(([path, n]) => [path, n]),
  };
}

/** Reads a manifest, or says why it can't be used. */
export function parseManifest(json: string): BundleManifest {
  let m: Partial<BundleManifest>;
  try {
    m = JSON.parse(json) as Partial<BundleManifest>;
  } catch {
    throw new Error("The bundle's song list is damaged.");
  }
  if (m?.format !== BUNDLE_FORMAT) throw new Error("This file is not a Sanctuary Bundle.");
  if (typeof m.version !== "number" || m.version > BUNDLE_VERSION) {
    throw new Error("This bundle was made by a newer Sanctuary Deck. Update this computer's Sanctuary Deck to open it.");
  }
  const songs = Array.isArray(m.songs) ? m.songs.filter((s) => s && typeof s.title === "string" && Array.isArray(s.slides)) : [];
  return {
    format: BUNDLE_FORMAT,
    version: m.version,
    kind: m.kind === "folder" || m.kind === "playlist" ? m.kind : "songs",
    title: typeof m.title === "string" ? m.title : "Bundle",
    created: typeof m.created === "string" ? m.created : "",
    songs,
    folders: Array.isArray(m.folders) ? m.folders.filter((f): f is string => typeof f === "string" && !!f.trim()) : [],
    presets: Array.isArray(m.presets) ? m.presets.filter((p) => p && typeof p.id === "string" && p.style) : [],
    media: Array.isArray(m.media) ? m.media.filter((x) => x && typeof x.id === "string" && typeof x.path === "string") : [],
    ...(m.playlist && Array.isArray(m.playlist.items) ? { playlist: { name: String(m.playlist.name || "Playlist"), date: m.playlist.date, items: m.playlist.items, ...(asVariables(m.playlist.variables) ? { variables: asVariables(m.playlist.variables) } : {}) } } : {}),
  };
}

export interface Unpacked {
  /** Songs added to the library. */
  added: number;
  /** Songs that were already here (same title, author and words), used as they are. */
  existing: number;
  /** Folder bundles: the top folder the songs went into. */
  folder?: string;
  /** Playlist bundles: the new playlist's id. */
  serviceId?: string;
}

/** Words that make a song the same song: title, author and every slide's text. */
const sameSong = (a: Song, b: Song): boolean =>
  a.title.trim().toLowerCase() === b.title.trim().toLowerCase() &&
  (a.author ?? "").trim().toLowerCase() === (b.author ?? "").trim().toLowerCase() &&
  a.slides.length === b.slides.length &&
  a.slides.every((s, i) => s.text === b.slides[i].text);

/**
 * Adds a bundle's contents to the library. `files` maps names in the bundle to where they were
 * copied on this computer; a file the bundle didn't carry keeps its own name, so the team media
 * folder can still find it by name. Songs already in the library are reused, not doubled.
 */
export function unpackBundle(lib: Library, m: BundleManifest, files: Map<string, string>): Unpacked {
  const local = (p: string): string => (p.startsWith("media/") ? (files.get(p) ?? originalName(p)) : p);

  for (const p of m.presets) if (!lib.presets.some((x) => x.id === p.id)) lib.presets.push(structuredClone(p));

  const mediaIds = new Map<string, string>();
  for (const item of m.media) {
    const path = local(item.path);
    const same = lib.media.find((x) => x.path === path);
    if (same) mediaIds.set(item.id, same.id);
    else {
      const id = uid();
      mediaIds.set(item.id, id);
      lib.media.push({ ...item, id, path });
    }
  }

  const songIds = new Map<string, string>();
  let added = 0;
  let existing = 0;
  for (const raw of m.songs) {
    const song = structuredClone(raw);
    mapSongPaths(song, local);
    song.slides = song.slides.map((sl) => ({ ...sl, id: uid(), ...(sl.media?.id ? { media: { ...sl.media, id: mediaIds.get(sl.media.id) ?? sl.media.id } } : {}) }));
    if (song.mediaId) song.mediaId = mediaIds.get(song.mediaId) ?? song.mediaId;
    const isSong = !song.kind || song.kind === "song";
    const twin = isSong ? lib.songs.find((s) => (!s.kind || s.kind === "song") && sameSong(s, song)) : undefined;
    if (twin) {
      songIds.set(raw.id, twin.id);
      existing++;
      continue;
    }
    song.id = uid();
    songIds.set(raw.id, song.id);
    lib.songs.push(song);
    if (isSong) added++;
  }

  for (const f of m.folders) if (!lib.songFolders.includes(f)) lib.songFolders.push(f);

  let serviceId: string | undefined;
  if (m.playlist) {
    const taken = new Set(lib.services.map((s) => s.name.toLowerCase()));
    let name = m.playlist.name;
    if (taken.has(name.toLowerCase())) name = `${name} (imported)`;
    serviceId = uid();
    lib.services.push({
      id: serviceId,
      name,
      date: m.playlist.date,
      ...(m.playlist.variables ? { variables: { ...m.playlist.variables } } : {}),
      updatedAt: Date.now(),
      items: m.playlist.items
        .filter((p) => p.header || (p.songId && songIds.has(p.songId)))
        .map((p) => ({ id: uid(), ...(p.header ? { header: { ...p.header } } : { songId: songIds.get(p.songId!)! }) })),
    });
  }

  return {
    added,
    existing,
    ...(m.kind === "folder" && m.folders.length ? { folder: m.folders.find((f) => !f.includes("/")) ?? m.folders[0] } : {}),
    ...(serviceId ? { serviceId } : {}),
  };
}
