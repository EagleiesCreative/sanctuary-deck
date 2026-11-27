// ---------------------------------------------------------------- team media folder

// The shared library only carries songs and services; pictures, videos and audio stay out of it.
// Instead each computer names the team's media folder (e.g. "Stagecast Media" in Google Drive,
// set in Preferences ▸ Library), and the sync app moves those files. Stagecast:
//  - copies anything imported into that folder, so a song only ever points at files the team has;
//  - can gather a computer's existing media into it once ("Copy this computer's media into it");
//  - finds a song's file there by name when its path doesn't exist on this computer.
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { baseName, plural, toast } from "./dom";
import { lib, persist } from "./state";
import { openPrefs } from "./show-view";

const FOLDER_KEY = "stagecast.media.folder";

export function mediaFolder(): string {
  try {
    return localStorage.getItem(FOLDER_KEY) ?? "";
  } catch {
    return "";
  }
}

/** Header for save_media: pasted and PowerPoint pictures go to the media folder's "Imported". */
export const mediaFolderHeader = (): Record<string, string> => (mediaFolder() ? { "x-dir": encodeURIComponent(mediaFolder()) } : {});

/** Media folder files by lower-case file name (first one wins), refreshed when asked. */
let index = new Map<string, string>();
let indexed = "";

export const fileKey = (p: string): string => baseName(p).toLowerCase();

/** Reads the media folder's file list (cached until the folder changes or `fresh`). */
export async function mediaFolderIndex(fresh = false): Promise<Map<string, string>> {
  const folder = mediaFolder();
  if (!folder) return new Map();
  if (!fresh && indexed === folder) return index;
  try {
    const files = await invoke<string[]>("media_index", { folder });
    index = new Map();
    for (const f of files) if (!index.has(fileKey(f))) index.set(fileKey(f), f);
    indexed = folder;
  } catch (err) {
    console.warn("media folder could not be read", err);
    return new Map();
  }
  return index;
}

/**
 * Copies files into the media folder (when one is set) and returns their paths there, in order.
 * A file that can't be copied keeps its own path, with a message, so importing never fails.
 */
export async function intoMediaFolder(paths: string[]): Promise<string[]> {
  const folder = mediaFolder();
  if (!folder || !paths.length) return paths;
  if (paths.length > 1) toast(`Copying ${plural(paths.length, "file")} into the media folder…`);
  const out: string[] = [];
  for (const p of paths) {
    try {
      const copied = await invoke<string>("media_copy_in", { folder, path: p });
      out.push(copied);
      index.set(fileKey(copied), copied);
    } catch (err) {
      toast(`Kept “${baseName(p)}” where it is: ${String(err)}`);
      out.push(p);
    }
  }
  return out;
}

/** One file, for pickers that take a single file. */
export const intoMediaFolderOne = async (path: string): Promise<string> => (await intoMediaFolder([path]))[0];

/** Every file the library points at: media items, slide backgrounds, slide audio, overlays. */
function usedPaths(): string[] {
  const paths = new Set<string>();
  for (const m of lib.media) paths.add(m.path);
  for (const s of lib.songs) {
    for (const bg of [s.bg, ...s.slides.map((sl) => sl.bg)]) if (bg && "path" in bg) paths.add(bg.path);
    for (const sl of s.slides) if (sl.audio) paths.add(sl.audio.path);
    for (const sl of s.slides) if (sl.media && sl.media.kind !== "input") paths.add(sl.media.path);
  }
  for (const o of lib.overlays) paths.add(o.path);
  return [...paths];
}

/**
 * Copies every file this computer's library uses into the media folder and points the library
 * at the copies (songs then sync with paths other computers can find by name). Files that aren't
 * on this computer are skipped.
 */
export async function gatherMedia(): Promise<void> {
  const folder = mediaFolder();
  if (!folder) {
    // Walk them to choosing one instead of just saying it's missing.
    openPrefs("library:setup");
    return;
  }
  const all = usedPaths();
  let here: boolean[];
  try {
    here = await invoke<boolean[]>("paths_exist", { paths: all });
  } catch {
    return;
  }
  const todo = all.filter((_, i) => here[i]);
  if (!todo.length) {
    toast("No media files to copy");
    return;
  }
  toast(`Copying ${plural(todo.length, "file")} into the media folder…`);
  const moved = new Map<string, string>();
  let done = 0;
  for (const p of todo) {
    try {
      const to = await invoke<string>("media_copy_in", { folder, path: p });
      if (to !== p) moved.set(p, to);
      index.set(fileKey(to), to);
    } catch (err) {
      console.warn("not copied", p, err);
    }
    done++;
    if (done % 10 === 0 && done < todo.length) toast(`Copying… ${done} of ${todo.length}`);
  }
  const at = (p: string): string => moved.get(p) ?? p;
  for (const m of lib.media) m.path = at(m.path);
  for (const o of lib.overlays) o.path = at(o.path);
  for (const s of lib.songs) {
    for (const holder of [s, ...s.slides]) if (holder.bg && "path" in holder.bg) holder.bg = { ...holder.bg, path: at(holder.bg.path) };
    for (const sl of s.slides) if (sl.audio) sl.audio = { ...sl.audio, path: at(sl.audio.path) };
    for (const sl of s.slides) if (sl.media && sl.media.kind !== "input") sl.media = { ...sl.media, path: at(sl.media.path) };
  }
  persist();
  const skipped = all.length - todo.length;
  toast(`Media folder ready: ${plural(todo.length, "file")} in place${skipped ? `, ${skipped} not on this computer` : ""}`);
}

/** Wires the Preferences events. Called once from main.ts; `onChange` re-checks the library's media. */
export function initMediaFolder(onChange: () => void): void {
  void listen<string>("media-folder-changed", () => {
    indexed = "";
    onChange();
  });
  void listen("media-gather", () => void gatherMedia().then(onChange));
}
