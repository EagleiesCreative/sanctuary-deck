// Right-click menus in the operator window: on slides and the pictures in them, presentations in
// the slide view, playlist rows, library songs, media tiles and Scripture, and in the editor on its
// slide strip, canvas objects and Objects list. Each offers what that thing's buttons and
// double-clicks do, plus settings and delete, so nothing needs a hunt for a button. Editor entries
// press the editor's own buttons, so they share its undo.
import { uid } from "../shared/store";
import { type Song } from "../shared/types";
import { $, popMenuAt, toast, type MenuItem } from "./dom";
import { folderLeaf, folderParent, folderTitle, songFolderNames } from "../shared/store";
import { deleteFolder, deleteFolderAndSongs, moveFolder, moveToFolder, newFolder, openFolder, renameFolderInPlace, renameSongInPlace } from "./library";
import { ed, MAIN, objLook, selectBox } from "./editor/editor";
import { deleteSong, editSelected, selectSlide } from "./editor/split";
import { addPassage, addShownPassage, hasPassage, passageText } from "./scripture";
import { exportBundle } from "./bundle";
import { push } from "./frame";
import { applySlideMedia, goLive } from "./navigation";
import { addFromLibrary, addSection, moveItem, removeItem } from "./playlist";
import { renderStack } from "./show-view";
import { bringToFront, deleteObject, fitPicture } from "./slide-pictures";
import { editable, itemSong, lib, live, liveOnShown, persist, songOf, ui } from "./state";

const clone = <T>(v: T): T => structuredClone(v);

/** Opens the editor on one slide of a playlist item. */
function editSlide(item: number, i: number): void {
  ui.selected = item;
  editSelected("edit");
  if (ui.editMode) selectSlide(i);
}

/** After slides were added or removed before the live one, keeps the same slide on air. */
function shiftLive(item: number, from: number, by: number): void {
  if (live.item === item && liveOnShown() && live.slide >= from) live.slide = Math.max(0, live.slide + by);
}

function duplicateSlide(item: number, i: number): void {
  const song = itemSong(item);
  const sl = song?.slides[i];
  if (!song || !sl) return;
  const copy = clone(sl);
  copy.id = uid();
  for (const b of copy.boxes ?? []) b.id = uid();
  song.slides.splice(i + 1, 0, copy);
  shiftLive(item, i + 1, 1);
  persist();
  renderStack();
}

function deleteSlide(item: number, i: number): void {
  const song = itemSong(item);
  if (!song || song.slides.length < 2) return;
  const wasLive = live.item === item && liveOnShown() && live.slide === i;
  song.slides.splice(i, 1);
  if (!wasLive) shiftLive(item, i + 1, -1);
  else live.slide = Math.min(i, song.slides.length - 1);
  persist();
  renderStack();
  if (wasLive) push();
  toast(`Deleted slide ${i + 1}`);
}

function slideChanged(item: number, i: number): void {
  persist();
  renderStack();
  if (live.item === item && live.slide === i && liveOnShown()) push();
}

function slideMenu(item: number, i: number, song: Song): MenuItem[] {
  const sl = song.slides[i];
  const items: MenuItem[] = [
    { label: "Go Live", run: () => goLive(item, i) },
    { label: "Edit Slide…", run: () => editSlide(item, i), disabled: !editable(song) },
    { label: "Duplicate Slide", run: () => duplicateSlide(item, i), disabled: song.kind === "media" || song.kind === "audio" },
  ];
  const removals: MenuItem[] = [];
  if (sl.media)
    removals.push({
      label: sl.media.kind === "video" ? "Remove Video" : sl.media.kind === "input" ? "Remove Video Input" : "Remove Background Picture",
      run: () => {
        delete sl.media;
        slideChanged(item, i);
        if (live.item === item && live.slide >= i) applySlideMedia(true);
      },
    });
  if (sl.audio && song.kind !== "audio")
    removals.push({
      label: "Remove Sound",
      run: () => {
        delete sl.audio;
        slideChanged(item, i);
      },
    });
  return [...items, "sep", ...removals, { label: "Delete Slide", danger: true, run: () => deleteSlide(item, i), disabled: song.slides.length < 2 }];
}

function pictureMenu(item: number, i: number, k: number, song: Song): MenuItem[] {
  return [
    { label: "Fill Slide", run: () => fitPicture(item, i, k) },
    { label: "Bring to Front", run: () => bringToFront(item, i, k), disabled: k === (song.slides[i].boxes?.length ?? 0) - 1 },
    { label: "Edit Slide…", run: () => editSlide(item, i), disabled: !editable(song) },
    "sep",
    { label: "Delete Picture", danger: true, run: () => deleteObject(item, i, k) },
  ];
}

function itemMenu(item: number): MenuItem[] {
  const song = itemSong(item);
  const last = lib.playlist.length - 1;
  return [
    { label: "Go Live", run: () => goLive(item, 0), disabled: !song },
    {
      label: "Edit…",
      run: () => {
        ui.selected = item;
        editSelected("edit");
      },
      disabled: !editable(song),
    },
    "sep",
    { label: "Move Up", run: () => moveItem(item, item - 1), disabled: item === 0 },
    { label: "Move Down", run: () => moveItem(item, item + 1), disabled: item === last },
    "sep",
    { label: "New Section Above", run: () => addSection(item) },
    "sep",
    { label: "Remove from Playlist", danger: true, run: () => void removeItem(item) },
  ];
}

function sectionMenu(li: HTMLElement, item: number): MenuItem[] {
  const click = (act: string) => () => li.querySelector<HTMLElement>(`[data-act="${act}"]`)?.click();
  const last = lib.playlist.length - 1;
  return [
    { label: "Rename…", run: click("rename") },
    { label: "Change Colour", run: click("color") },
    "sep",
    { label: "Move Up", run: () => moveItem(item, item - 1), disabled: item === 0 },
    { label: "Move Down", run: () => moveItem(item, item + 1), disabled: item === last },
    "sep",
    { label: "New Section Above", run: () => addSection(item) },
    "sep",
    { label: "Remove Section", danger: true, run: () => void removeItem(item) },
  ];
}

function songMenu(id: string): MenuItem[] {
  const song = songOf(id);
  if (!song) return [];
  // Filing: one entry per other folder, plus a new folder and taking it out.
  const folders = songFolderNames(lib).filter((f) => f !== song.folder);
  const filing: MenuItem[] = [
    ...folders.slice(0, 12).map((f) => ({ label: `Move to “${folderTitle(f)}”`, run: () => moveToFolder([id], f) })),
    {
      label: "Move to New Folder…",
      run: () => {
        const name = newFolder();
        moveToFolder([id], name);
      },
    },
    ...(song.folder ? [{ label: `Take Out of “${folderLeaf(song.folder)}”`, run: () => moveToFolder([id], "") }] : []),
  ];
  return [
    { label: "Add to Playlist", run: () => addFromLibrary(id) },
    { label: "Edit…", run: () => $("library").querySelector<HTMLElement>(`[data-act="edit"][data-id="${CSS.escape(id)}"]`)?.click() },
    { label: "Rename…", run: () => renameSongInPlace(id) },
    "sep",
    ...filing,
    "sep",
    { label: "Export as Sanctuary Bundle…", run: () => void exportBundle({ kind: "songs", ids: [id] }) },
    "sep",
    { label: "Delete…", danger: true, run: () => void deleteSong(song) },
  ];
}

function folderMenu(name: string): MenuItem[] {
  return [
    { label: "Open", run: () => openFolder(name) },
    { label: "Rename…", run: () => renameFolderInPlace(name) },
    { label: "New Folder Inside", run: () => void newFolder(name) },
    { label: "New Folder Beside It", run: () => void newFolder(folderParent(name)) },
    ...(folderParent(name) ? [{ label: "Move to the Top", run: () => moveFolder(name, "") }] : []),
    "sep",
    { label: "Export Folder as Sanctuary Bundle…", run: () => void exportBundle({ kind: "folder", folder: name }) },
    "sep",
    { label: "Delete Folder (keeps its songs)", danger: true, run: () => deleteFolder(name) },
    { label: "Delete Folder and Its Songs…", danger: true, run: () => void deleteFolderAndSongs(name) },
  ];
}

function mediaMenu(tile: HTMLElement): MenuItem[] {
  const m = lib.media.find((x) => x.id === tile.dataset.id);
  if (!m) return [];
  return [
    { label: m.kind === "audio" ? "Listen" : "Show Behind Slides", run: () => tile.click() },
    "sep",
    { label: "Remove from Media", danger: true, run: () => tile.querySelector<HTMLElement>('[data-act="media-del"]')?.click() },
  ];
}

// ---- Scripture

function hitMenu(ref: string): MenuItem[] {
  return [
    {
      label: "Show Passage",
      run: () => {
        const input = $<HTMLInputElement>("sc-input");
        input.value = ref;
        input.dispatchEvent(new Event("input"));
      },
    },
    { label: "Add to Playlist", run: () => void addPassage(ref, false) },
    { label: "Add and Go Live", run: () => void addPassage(ref, true) },
  ];
}

function passageMenu(): MenuItem[] {
  return [
    { label: "Add to Playlist", run: () => addShownPassage(false) },
    { label: "Add and Go Live", run: () => addShownPassage(true) },
    "sep",
    {
      label: "Copy Passage",
      run: () =>
        void navigator.clipboard.writeText(passageText()).then(
          () => toast("Copied the passage"),
          () => toast("Couldn't copy: select the verses and press Cmd/Ctrl+C"),
        ),
    },
  ];
}

// ---- editor (the editor's own buttons do the work, with undo)

const press = (id: string) => (): void => $(id).click();

function stripMenu(i: number): MenuItem[] {
  selectSlide(i, false);
  const n = ed.draft.slides.length;
  return [
    { label: "New Slide After", run: press("sl-add") },
    { label: "Duplicate Slide", run: press("sl-dup") },
    "sep",
    { label: "Move Up", run: press("sl-up"), disabled: i === 0 },
    { label: "Move Down", run: press("sl-down"), disabled: i === n - 1 },
    { label: "Merge with Next", run: press("sl-merge"), disabled: i === n - 1 },
    "sep",
    { label: n > 1 ? "Delete Slide" : "Clear Slide", danger: true, run: press("sl-del") },
  ];
}

function objectMenu(id: string): MenuItem[] {
  selectBox(id, false);
  const main = id === MAIN;
  const hidden = !!objLook(id).hidden;
  return [
    { label: "Duplicate", run: press("ob-dup"), disabled: main },
    { label: hidden ? "Show" : "Hide", run: () => document.querySelector<HTMLElement>(`#ed-objs [data-eye="${CSS.escape(id)}"]`)?.click() },
    "sep",
    { label: "Bring to Front", run: press("ob-front") },
    { label: "Bring Forward", run: press("ob-fwd") },
    { label: "Send Backward", run: press("ob-bwd") },
    { label: "Send to Back", run: press("ob-back") },
    "sep",
    main ? { label: "Reset Position", run: press("bx-reset") } : { label: "Delete", danger: true, run: press("bx-del") },
  ];
}

function canvasMenu(): MenuItem[] {
  return [
    { label: "Add Text Box", run: press("bx-add") },
    { label: "Add Rectangle", run: press("ob-rect") },
    { label: "Add Ellipse", run: press("ob-ellipse") },
    { label: "Add Picture…", run: press("ob-image") },
  ];
}

/** Right-click in the editor: its slide strip, an object on the canvas or in the Objects list, or the canvas. */
function editorMenuFor(t: HTMLElement): MenuItem[] {
  const strip = t.closest<HTMLElement>("#ed-strip .strip-item[data-i]");
  if (strip) return stripMenu(Number(strip.dataset.i));
  const obj = t.closest<HTMLElement>("#ed-boxes [data-box], #ed-objs [data-obj]");
  if (obj) return objectMenu(obj.dataset.box ?? obj.dataset.obj!);
  if (t.closest("#ed-canvas")) return canvasMenu();
  return [];
}

/** What a right-click at this element offers, or nothing (the browser's own menu stays off). */
function menuFor(t: HTMLElement): MenuItem[] {
  if (ui.editMode) return editorMenuFor(t);
  const hit = t.closest<HTMLElement>("#sc-results .hit[data-ref]");
  if (hit) return hitMenu(hit.dataset.ref!);
  if (t.closest("#sc-results .verse-list") && hasPassage()) return passageMenu();
  const pic = t.closest<HTMLElement>("#stack [data-box]");
  const card = t.closest<HTMLElement>("#stack .slide[data-item]");
  if (card) {
    const item = Number(card.dataset.item);
    const i = Number(card.dataset.i);
    const song = itemSong(item);
    if (!song?.slides[i]) return [];
    return pic ? pictureMenu(item, i, Number(pic.dataset.box), song) : slideMenu(item, i, song);
  }
  const head = t.closest<HTMLElement>("#stack .pres-head[data-i]");
  if (head) return itemMenu(Number(head.dataset.i));
  const row = t.closest<HTMLElement>("#playlist li[data-i]");
  if (row) return lib.playlist[Number(row.dataset.i)]?.header ? sectionMenu(row, Number(row.dataset.i)) : itemMenu(Number(row.dataset.i));
  if (t.closest("#playlist")) return [{ label: "New Section", run: () => addSection() }];
  const folder = t.closest<HTMLElement>("#song-folders [data-folder]");
  if (folder) return folderMenu(folder.dataset.folder!);
  if (t.closest('#bin-side [data-bin="songs"], #bin-side .side-head')) return [{ label: "New Song Folder", run: () => void newFolder() }];
  const song = t.closest<HTMLElement>("#library li[data-id]");
  if (song) return songMenu(song.dataset.id!);
  const tile = t.closest<HTMLElement>("#media-grid .media-tile[data-id]");
  if (tile) return mediaMenu(tile);
  return [];
}

/** Wires the right-click menus. Called once from main.ts. */
export function initContextMenus(): void {
  document.addEventListener("contextmenu", (e) => {
    const t = e.target as HTMLElement;
    // Text being typed or selected keeps the system menu (copy, paste, spelling).
    if (t.closest("input, textarea, [contenteditable]:not([contenteditable='false'])")) return;
    if (!window.getSelection()?.isCollapsed && t.closest("#sc-results")) return;
    const items = menuFor(t);
    if (!items.length) return;
    e.preventDefault();
    popMenuAt(e.clientX, e.clientY, items);
  });
}
