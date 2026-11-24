// Macros: describe their actions in plain words, and drop actions that point at deleted things.
import type { Library } from "./store";
import type { Macro, MacroAction } from "./types";

type Refs = Pick<Library, "countdowns" | "overlays" | "musicPlaylists" | "playlist" | "songs">;

const named = <T extends { id: string; name: string }>(list: T[], id: string | undefined): string =>
  list.find((x) => x.id === id)?.name ?? "(deleted)";

function itemName(lib: Refs, itemId: string): string {
  const item = lib.playlist.find((p) => p.id === itemId);
  if (!item) return "(deleted)";
  if (item.header) return item.header.title;
  return lib.songs.find((s) => s.id === item.songId)?.title ?? "(deleted)";
}

/** One line a volunteer can read, e.g. "Start countdown “Service start”". */
export function describeAction(a: MacroAction, lib: Refs): string {
  switch (a.do) {
    case "music":
      return a.op === "play" ? `Play music “${named(lib.musicPlaylists, a.playlistId)}”` : "Fade out the music";
    case "countdown": {
      const verb = a.op === "start" ? "Start" : a.op === "pause" ? "Pause" : "Reset";
      return `${verb} countdown “${named(lib.countdowns, a.id)}”`;
    }
    case "overlay":
      return `${a.on ? "Show" : "Hide"} overlay “${named(lib.overlays, a.id)}”`;
    case "lowerThird":
      return a.on ? "Show the lower third" : "Hide the lower third";
    case "message":
      return a.text ? `Stage message “${a.text}”` : "Clear the stage message";
    case "clear":
      return a.what === "slide" ? "Clear the slide" : a.what === "props" ? "Clear props" : "Clear everything";
    case "blackout":
      return a.on ? "Blackout on" : "Blackout off";
    case "goLive":
      return `Go live: “${itemName(lib, a.itemId)}”`;
    case "stopCue":
      return "Stop slide audio";
  }
}

/** Whether an action still points at things that exist. */
function valid(a: MacroAction, lib: Refs): boolean {
  switch (a.do) {
    case "music":
      return a.op !== "play" || lib.musicPlaylists.some((p) => p.id === a.playlistId);
    case "countdown":
      return lib.countdowns.some((c) => c.id === a.id);
    case "overlay":
      return lib.overlays.some((o) => o.id === a.id);
    case "goLive":
      return lib.playlist.some((p) => p.id === a.itemId && !!p.songId);
    default:
      return true;
  }
}

/** Macros without actions that point at deleted countdowns, overlays, music playlists or playlist items. */
export function cleanMacros(macros: Macro[], lib: Refs): Macro[] {
  return macros.map((m) => ({ ...m, actions: m.actions.filter((a) => valid(a, lib)) }));
}
