import { type Library, saveLibrary, onSaveError } from "../shared/store";
import { DEFAULT_THEME, type BoxFrame, type LowerThird, type OutputInfo, type PlaylistItem, type Song, type Theme, type Slide } from "../shared/types";
import { toast, $ } from "./dom";
import { stampActiveService } from "./services";
import { syncChanges } from "./sync";

// ---------------------------------------------------------------- state

// Filled from disk in `boot()`; the object itself never changes, so closures can hold on to it.
export const lib: Library = { songs: [], playlist: [], services: [], media: [], theme: { ...DEFAULT_THEME }, presets: [], countdowns: [], musicPlaylists: [], overlays: [], macros: [], songFolders: [] };

export const live = {
  item: -1,
  slide: -1,
  blackout: false,
  clearText: false,
  /** The service the live item belongs to; it stays live while another service is shown. */
  serviceId: "",
  /**
   * The live song as it was when another computer changed it: the screen keeps showing this until
   * the operator moves (go live, Next, Clear), so a shared edit never jumps the show.
   */
  held: null as Song | null,
  /** The live video background and when it started; see Frame.bgStart. */
  videoPath: "",
  videoStart: 0,
};

export type BinTab = "songs" | "scripture" | "media";
export type InspTab = "timers" | "messages" | "props" | "audio";
/** State other modules change; a module-level `let` can't be reassigned from outside. */
export const ui = {
  /** False until the saved library has loaded, so nothing saves the empty placeholder over it. */
  booted: false,
  selected: -1,
  query: "",
  plFilter: "",
  lowerThird: { text: "", sub: "", visible: false } as LowerThird,
  /** Overlays switched on (ids); not saved, so a restart starts clean. */
  overlaysOn: [] as string[],
  message: "",
  outputs: [] as OutputInfo[],
  librarySel: "",
  /** The song folder the Songs bin shows; "" = every song. */
  songFolder: "",
  /** The song folder being renamed in place in the list beside the bin. */
  renamingFolder: "",
  /** The song being renamed in place in the Songs bin. */
  renamingSong: "",
  mediaFilter: "all" as "all" | "image" | "video" | "audio" | "live",
  renaming: -1, // playlist index of the section being renamed in place
  editMode: false,
};

/**
 * Picture and video files named by songs that came from another computer may live elsewhere here
 * (or not at all). `alias` maps such a path to a local file with the same name; `missing` lists
 * the ones not found. The shared song keeps its own path, so computers don't fight over it.
 */
export const mediaPaths = { alias: new Map<string, string>(), missing: new Set<string>() };
export const localPath = (path: string): string => mediaPaths.alias.get(path) ?? path;
export const localBg = <T extends { kind: string; path?: string }>(bg: T): T => (bg.path && mediaPaths.alias.has(bg.path) ? { ...bg, path: localPath(bg.path) } : bg);

/** The running order the live item indexes into (the shown one, unless the operator switched services while live). */
export const liveItems = (): PlaylistItem[] => (live.serviceId ? lib.services.find((s) => s.id === live.serviceId)?.items : undefined) ?? lib.playlist;
/** True when nothing is live or the live item is in the service on show, so `live.item` indexes `lib.playlist`. */
/** The variable values of the playlist on show (thumbnails, the editor). */
export const shownVariables = (): Record<string, string> | undefined => lib.services.find((s) => s.items === lib.playlist)?.variables;
/** The variable values of the live item's playlist (the outputs). */
export const liveVariables = (): Record<string, string> | undefined =>
  (live.serviceId ? lib.services.find((s) => s.id === live.serviceId)?.variables : undefined) ?? (liveItems() === lib.playlist ? shownVariables() : undefined);
export const liveOnShown = (): boolean => live.item < 0 || liveItems() === lib.playlist;
export const liveSong = (): Song | undefined => live.held ?? songOf(liveItems()[live.item]?.songId);
export const songOf = (songId: string | undefined): Song | undefined => lib.songs.find((s) => s.id === songId);
export const itemSong = (index: number): Song | undefined => songOf(lib.playlist[index]?.songId);
export const persist = (): void => {
  if (!ui.booted) return;
  stampActiveService();
  saveLibrary(lib);
  syncChanges();
};
let lastSaveWarning = 0;

// An unexpected error must not stop the show: log it, say so once, and carry on.
let lastCrashWarning = 0;
export function warnUnexpected(err: unknown): void {
  console.error("unexpected error", err);
  if (Date.now() - lastCrashWarning < 30_000) return;
  lastCrashWarning = Date.now();
  toast("Something went wrong. The show is still running.");
}

/** The keyboard shortcut card (? key, toolbar button, Help menu). */
export function openKeys(): void {
  const dlg = $<HTMLDialogElement>("keys-dlg");
  if (!dlg.open) dlg.showModal();
}
const presetStyle = (id: string | undefined): Partial<Theme> => (id ? lib.presets.find((p) => p.id === id)?.style : undefined) ?? {};
/** Global theme → presentation preset → presentation overrides → slide preset → slide overrides. */
export const themeFor = (song: Song | undefined, slide?: Slide): Theme => ({
  ...lib.theme,
  ...presetStyle(song?.presetId),
  ...(song?.style ?? {}),
  ...presetStyle(slide?.presetId),
  ...(slide?.style ?? {}),
});
/**
 * Where a slide's text sits: its own place if it was moved, else its preset's (a "Lower" preset
 * puts the text low on every slide that follows it, imported ones too), else the standard place.
 */
export const frameFor = (song: Song | undefined, slide: Slide | undefined): BoxFrame | undefined => {
  if (slide?.frame) return slide.frame;
  const id = slide?.presetId ?? song?.presetId;
  return id ? lib.presets.find((p) => p.id === id)?.frame : undefined;
};
export const editable = (song: Song | undefined): boolean => !!song && (!song.kind || song.kind === "song");

/** Index of the next/previous playlist entry that is a presentation (section headers are skipped). */
export function stepItem(from: number, dir: 1 | -1): number {
  for (let i = from + dir; i >= 0 && i < lib.playlist.length; i += dir) if (itemSong(i)) return i;
  return -1;
}
export const firstSong = (): number => (itemSong(0) ? 0 : stepItem(0, 1));

/** Wires this module's controls. Called once from main.ts, in the original order. */
export function initState(): void {

  onSaveError((err) => {
    console.error("could not save library", err);
    // One warning every 30 s is enough; repeated failures would otherwise flood the screen.
    if (Date.now() - lastSaveWarning < 30_000) return;
    lastSaveWarning = Date.now();
    toast("Could not save your library. Check disk space and permissions.");
  });
  window.addEventListener("error", (e) => warnUnexpected(e.error ?? e.message));
  window.addEventListener("unhandledrejection", (e) => warnUnexpected(e.reason));
}
