import { blockAt, moveBlock } from "../shared/reorder";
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

/** Adds a section header at `at` (default: the end) and opens its name for typing, e.g. “Sermon”. */
export function addSection(at = lib.playlist.length): void {
  const index = Math.max(0, Math.min(at, lib.playlist.length));
  const color = SECTION_COLORS[lib.playlist.filter((p) => p.header).length % SECTION_COLORS.length];
  lib.playlist.splice(index, 0, { id: uid(), header: { title: "New section", color } });
  if (liveOnShown() && live.item >= index) live.item++;
  if (ui.selected >= index) ui.selected++;
  ui.plFilter = "";
  $<HTMLInputElement>("pl-filter").value = "";
  ui.renaming = index;
  persist();
  renderPlaylist();
  renderStack();
  $("playlist").querySelector(".sec-input")?.scrollIntoView({ block: "nearest" });
}

/** Moves a run of playlist entries before what is now at `to`, keeping the live and selected items. */
export function moveEntries(from: number, count: number, to: number): boolean {
  const r = moveBlock(lib.playlist, from, count, to);
  if (!r) return false;
  const onShown = liveOnShown();
  // In place: lib.playlist is the open service's own items array.
  lib.playlist.splice(0, lib.playlist.length, ...r.list);
  if (onShown) live.item = r.map(live.item);
  ui.selected = r.map(ui.selected);
  persist();
  renderPlaylist();
  renderStack();
  return true;
}

// ---------------------------------------------------------------- dragging rows

/**
 * Drag a playlist row to reorder it; dragging a section header takes its items along and only lands
 * between sections. Pointer events, not HTML drag and drop, which file drops switch off on Windows.
 */
export function initPlaylistDrag(): void {
  const host = $("playlist");
  const line = document.createElement("div");
  line.className = "pl-drop-line";
  let drag: { from: number; count: number; section: boolean; x: number; y: number; moved: boolean; to: number } | null = null;
  let swallowClick = false;

  const rows = (): HTMLElement[] => [...host.querySelectorAll<HTMLElement>("li[data-i]")];
  /** The drop spot nearest the pointer: before row t, or the end. Sections only land before a section or at the ends. */
  const targetAt = (y: number, d: NonNullable<typeof drag>): number => {
    const list = rows();
    if (!list.length) return -1;
    let best = -1;
    let dist = Infinity;
    const n = lib.playlist.length;
    for (let t = 0; t <= n; t++) {
      if (d.section && t > 0 && t < n && !lib.playlist[t].header) continue;
      const el = t < n ? list.find((r) => Number(r.dataset.i) === t) : null;
      const edge = el ? el.getBoundingClientRect().top : list[list.length - 1].getBoundingClientRect().bottom;
      if (Math.abs(edge - y) < dist) {
        dist = Math.abs(edge - y);
        best = t;
      }
    }
    return best;
  };
  const showLine = (t: number): void => {
    const d = drag;
    if (!d || t < 0 || (t >= d.from && t <= d.from + d.count)) return line.remove();
    const list = rows();
    const el = list.find((r) => Number(r.dataset.i) === t);
    const top = el ? el.offsetTop : list[list.length - 1].offsetTop + list[list.length - 1].offsetHeight;
    line.style.top = `${top - 1}px`;
    if (!line.isConnected) host.append(line);
  };
  const stop = (): void => {
    drag = null;
    line.remove();
    document.body.classList.remove("pl-dragging");
    host.querySelectorAll(".pl-carried").forEach((el) => el.classList.remove("pl-carried"));
  };

  host.addEventListener("pointerdown", (e) => {
    const t = e.target as HTMLElement;
    const li = t.closest<HTMLElement>("li[data-i]");
    if (e.button !== 0 || !li || t.closest("button, input") || ui.plFilter.trim() || ui.renaming >= 0) return;
    const i = Number(li.dataset.i);
    const b = blockAt(lib.playlist, i);
    drag = { ...b, section: !!lib.playlist[i]?.header, x: e.clientX, y: e.clientY, moved: false, to: -1 };
  });
  window.addEventListener("pointermove", (e) => {
    const d = drag;
    if (!d) return;
    if (!d.moved) {
      if (Math.hypot(e.clientX - d.x, e.clientY - d.y) < 4) return;
      d.moved = true;
      document.body.classList.add("pl-dragging");
      for (const el of rows()) {
        const k = Number(el.dataset.i);
        if (k >= d.from && k < d.from + d.count) el.classList.add("pl-carried");
      }
    }
    e.preventDefault();
    // Near the top or bottom edge the list scrolls, so a row can travel the whole playlist.
    const box = host.getBoundingClientRect();
    if (e.clientY < box.top + 18) host.scrollTop -= 10;
    else if (e.clientY > box.bottom - 18) host.scrollTop += 10;
    d.to = targetAt(e.clientY, d);
    showLine(d.to);
  });
  window.addEventListener("pointerup", () => {
    const d = drag;
    if (!d?.moved) return void (drag = null);
    stop();
    // The release also clicks the row under it, which would select another item.
    swallowClick = true;
    window.setTimeout(() => (swallowClick = false), 0);
    if (d.to >= 0) moveEntries(d.from, d.count, d.to);
  });
  window.addEventListener("pointercancel", stop);
  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && drag?.moved) stop();
  });
  host.addEventListener(
    "click",
    (e) => {
      if (!swallowClick) return;
      e.stopPropagation();
      e.preventDefault();
    },
    true,
  );
}
