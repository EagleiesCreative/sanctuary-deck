import { uid } from "../shared/store";
import { SECTION_COLORS } from "../shared/types";
import { ask } from "@tauri-apps/plugin-dialog";
import { lib, live, ui, persist, songOf, itemSong, liveOnShown } from "./state";
import { renderPlaylist, renderStack, renderNow } from "./show-view";
import { toast, $ } from "./dom";
import { pruneHidden } from "./ndi-out";
import { push } from "./frame";

// ---------------------------------------------------------------- playlist ops

/** Adds a presentation to the end of the playlist and selects it. */
/** Adds a presentation to the playlist at `at` (default: the end) and selects it. */
export function addToPlaylist(songId: string, at = lib.playlist.length): number {
  const index = Math.max(0, Math.min(at, lib.playlist.length));
  lib.playlist.splice(index, 0, { id: uid(), songId });
  if (liveOnShown() && live.item >= index) live.item++; // keep the live slide on the same entry
  ui.selected = index;
  persist();
  renderPlaylist();
  renderStack();
  renderNow();
  document.getElementById(`pres-${index}`)?.scrollIntoView({ block: "start", behavior: "smooth" });
  return index;
}

export function addFromLibrary(songId: string): void {
  const song = songOf(songId);
  if (!song) return;
  addToPlaylist(songId);
  toast(`Added “${song.title}” to the playlist`);
}

export function moveItem(i: number, j: number): void {
  if (j < 0 || j >= lib.playlist.length) return;
  [lib.playlist[i], lib.playlist[j]] = [lib.playlist[j], lib.playlist[i]];
  const remap = (idx: number) => (idx === i ? j : idx === j ? i : idx);
  if (liveOnShown()) live.item = remap(live.item);
  ui.selected = remap(ui.selected);
  persist();
  renderPlaylist();
  renderStack();
}

/** Removes a playlist entry; asks first while something is live, so a mis-click can't derail a service. */
export async function removeItem(i: number): Promise<void> {
  if (!lib.playlist[i]) return;
  if (live.item >= 0 && liveOnShown()) {
    const name = lib.playlist[i].header?.title ?? itemSong(i)?.title ?? "this item";
    if (!(await ask(`Remove “${name}” from the playlist?`, { title: "Remove from playlist", kind: "warning" }))) return;
    if (!lib.playlist[i]) return;
  }
  lib.playlist.splice(i, 1);
  if (!liveOnShown()) {
    /* the live item is in another service */
  } else if (live.item === i) {
    live.item = -1;
    live.slide = -1;
  } else if (live.item > i) {
    live.item--;
  }
  if (ui.selected >= lib.playlist.length) ui.selected = lib.playlist.length - 1;
  pruneHidden();
  persist();
  renderPlaylist();
  renderStack();
  push();
}

export function addSection(): void {
  const color = SECTION_COLORS[lib.playlist.filter((p) => p.header).length % SECTION_COLORS.length];
  lib.playlist.push({ id: uid(), header: { title: "New section", color } });
  ui.renaming = lib.playlist.length - 1;
  persist();
  renderPlaylist();
  $("playlist").scrollTop = $("playlist").scrollHeight;
}
