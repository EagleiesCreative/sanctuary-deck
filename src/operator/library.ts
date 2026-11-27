import { icon } from "../shared/icons";
import { cleanFolderName, folderDepth, folderLeaf, folderParent, folderTitle, freeFolderName, inFolder, joinFolder, movedPath, songFolderNames } from "../shared/store";
import { ui, lib, persist } from "./state";
import { $, esc, plural, SVG, toast } from "./dom";
import { setBin } from "./tabs";
import { addToPlaylist } from "./playlist";
import { renderPlaylist, renderStack } from "./show-view";
import { deleteSongs } from "./editor/split";

// ---------------------------------------------------------------- library: songs

const FOLDER_ICON =
  '<svg class="folder" width="15" height="13" viewBox="0 0 20 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M1 3a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2z" /></svg>';

const isSong = (s: { kind?: string }): boolean => !s.kind || s.kind === "song";

export function renderLibrary(): void {
  const q = ui.query.trim().toLowerCase();
  const all = lib.songs.filter(isSong);
  const folders = songFolderNames(lib);
  if (ui.songFolder && !folders.includes(ui.songFolder)) ui.songFolder = "";
  $("count-songs").textContent = String(all.length);
  renderFolders(folders, all);
  if (!$("library").hidden) $("bin-name").textContent = ui.songFolder ? folderTitle(ui.songFolder) : "Songs";
  // A search looks through every song; otherwise the chosen folder.
  const songs = all
    .filter((s) => (q ? s.title.toLowerCase().includes(q) || s.author.toLowerCase().includes(q) : !ui.songFolder || s.folder === ui.songFolder))
    .sort((a, b) => a.title.localeCompare(b.title));
  $("library").innerHTML = songs.length
    ? songs
        .map(
          (s) => `<li class="song${s.id === ui.librarySel ? " selected" : ""}" data-act="pick" data-id="${esc(s.id)}" tabindex="0" title="Double-click or drag to the playlist to add it; drag onto a folder to file it; right-click to rename or delete">
            <span class="kind">${icon("music", 14)}</span>
            <span class="body">${
              ui.renamingSong === s.id ? `<input class="song-rename" value="${esc(s.title)}" aria-label="Song name" />` : `<span class="title">${esc(s.title)}</span>`
            }<span class="sub">${plural(s.slides.length, "slide")}${s.author ? ` · ${esc(s.author)}` : ""}${
              q && s.folder ? ` · ${esc(folderTitle(s.folder))}` : ""
            }</span></span>
            <span class="actions">
              <button data-act="edit" data-id="${esc(s.id)}" title="Edit" aria-label="Edit ${esc(s.title)}">${SVG.pencil}</button>
              <button data-act="add" data-id="${esc(s.id)}" title="Add to playlist" aria-label="Add ${esc(s.title)} to playlist">${SVG.plus}</button>
            </span>
          </li>`,
        )
        .join("")
    : `<li class="empty" style="grid-column:1/-1">${
        q ? "No matching songs." : ui.songFolder ? "No songs directly in this folder. Drag songs onto it, or right-click a song ▸ Move to Folder." : "No songs yet. Press + under the slides, or paste text."
      }</li>`;
  const field = $("library").querySelector<HTMLInputElement>(".song-rename");
  if (field) startSongRename(field);
}

function startSongRename(field: HTMLInputElement): void {
  const id = ui.renamingSong;
  field.focus();
  field.select();
  let done = false;
  const finish = (keep: boolean): void => {
    if (done) return;
    done = true;
    ui.renamingSong = "";
    const song = lib.songs.find((s) => s.id === id);
    const title = field.value.trim().slice(0, 120);
    if (keep && song && title && title !== song.title) {
      song.title = title;
      persist();
      renderPlaylist();
      renderStack();
    }
    renderLibrary();
    $("library").querySelector<HTMLElement>(`li[data-id="${CSS.escape(id)}"]`)?.focus();
  };
  field.addEventListener("keydown", (e) => {
    e.stopPropagation();
    if (e.key === "Enter") finish(true);
    else if (e.key === "Escape") finish(false);
  });
  // Typing a name mustn't click, drag or add the song.
  for (const ev of ["click", "dblclick", "pointerdown"]) field.addEventListener(ev, (e) => e.stopPropagation());
  field.addEventListener("blur", () => finish(true));
}

/** Opens a song's name for typing, in the Songs bin. */
export function renameSongInPlace(id: string): void {
  const song = lib.songs.find((s) => s.id === id);
  if (!song) return;
  // Show it where it is: its folder (or every song), not hidden by a search.
  if ((song.folder ?? "") !== ui.songFolder && ui.songFolder) ui.songFolder = song.folder ?? "";
  if ($("library").hidden) setBin("songs");
  ui.renamingSong = id;
  renderLibrary();
}

/** Folders showing their subfolders (the open folder's parents always do). */
const expanded = new Set<string>();

function expandTo(path: string): void {
  for (let p = folderParent(path); p; p = folderParent(p)) expanded.add(p);
}

const CHEVRON = '<svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>';

/** The folder tree under Songs, in the list beside the bin. */
function renderFolders(folders: string[], songs: { folder?: string }[]): void {
  const songsOpen = !$("library").hidden;
  document.querySelector('#bin-side [data-bin="songs"]')?.classList.toggle("active", songsOpen && !ui.songFolder);
  const hasKids = (f: string): boolean => folders.some((g) => folderParent(g) === f);
  // A folder shows when every folder above it is unfolded.
  const visible = (f: string): boolean => {
    for (let p = folderParent(f); p; p = folderParent(p)) if (!expanded.has(p)) return false;
    return true;
  };
  $("song-folders").innerHTML = folders
    .filter(visible)
    .map((f) => {
      const n = songs.filter((s) => s.folder === f).length;
      const cur = songsOpen && ui.songFolder === f;
      const indent = `style="--depth:${folderDepth(f)}"`;
      const fold = hasKids(f)
        ? `<span class="fold${expanded.has(f) ? " open" : ""}" data-fold="${esc(f)}" role="button" aria-label="${expanded.has(f) ? "Fold" : "Unfold"} ${esc(folderLeaf(f))}" aria-expanded="${expanded.has(f)}">${CHEVRON}</span>`
        : `<span class="fold none"></span>`;
      if (ui.renamingFolder === f)
        return `<div class="side-row folder-row renaming" ${indent}>${fold}${FOLDER_ICON}<input class="folder-name" value="${esc(folderLeaf(f))}" aria-label="Folder name" /></div>`;
      return `<button type="button" class="side-row folder-row${cur ? " active" : ""}" ${indent} data-folder="${esc(f)}" aria-current="${cur}" title="${esc(folderTitle(f))}: double-click to rename, drag onto another folder to put it inside">${fold}${FOLDER_ICON}<span class="grow">${esc(folderLeaf(f))}</span><span class="side-count">${n || ""}</span></button>`;
    })
    .join("");
  const input = $("song-folders").querySelector<HTMLInputElement>(".folder-name");
  if (input) startRename(input);
}

function startRename(input: HTMLInputElement): void {
  const from = ui.renamingFolder;
  input.focus();
  input.select();
  let done = false;
  const finish = (keep: boolean): void => {
    if (done) return;
    done = true;
    ui.renamingFolder = "";
    if (keep) renameFolder(from, input.value);
    renderLibrary();
  };
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") finish(true);
    else if (e.key === "Escape") finish(false);
  });
  for (const ev of ["click", "dblclick", "pointerdown"]) input.addEventListener(ev, (e) => e.stopPropagation());
  input.addEventListener("blur", () => finish(true));
}

/** Shows one folder's songs ("" = every song). */
export function openFolder(path: string): void {
  ui.songFolder = path;
  expandTo(path);
  ui.query = "";
  const search = document.getElementById("search") as HTMLInputElement | null;
  if (search) search.value = "";
  setBin("songs");
}

/** Makes a folder (inside `parent`, or at the top) and opens its name for typing. Returns its path. */
export function newFolder(parent = ""): string {
  const siblings = songFolderNames(lib).filter((f) => folderParent(f) === parent).map(folderLeaf);
  const path = joinFolder(parent, freeFolderName("New Folder", siblings));
  lib.songFolders.push(path);
  if (parent) expanded.add(parent);
  persist();
  ui.renamingFolder = path;
  openFolder(path);
  return path;
}

/** Makes sure a folder exists (an import or a move names it). */
export function ensureFolder(path: string): void {
  if (!songFolderNames(lib).some((f) => f.toLowerCase() === path.toLowerCase())) lib.songFolders.push(path);
}

/** Moves every folder path, song and open view from one folder path to another. */
function repath(from: string, to: string): void {
  lib.songFolders = [...new Set(lib.songFolders.map((f) => movedPath(f, from, to)))];
  if (!lib.songFolders.includes(to)) lib.songFolders.push(to);
  for (const s of lib.songs) if (s.folder) s.folder = movedPath(s.folder, from, to);
  ui.songFolder = movedPath(ui.songFolder, from, to);
  for (const e of [...expanded]) {
    expanded.delete(e);
    expanded.add(movedPath(e, from, to));
  }
}

const taken = (path: string, except: string): boolean => songFolderNames(lib).some((f) => f !== except && f.toLowerCase() === path.toLowerCase());

/** Renames a folder (its subfolders and songs come along). */
export function renameFolder(from: string, typed: string): void {
  const name = cleanFolderName(typed);
  const to = joinFolder(folderParent(from), name);
  if (!name || to === from) return;
  if (taken(to, from)) {
    toast(`There's already a folder called “${name}” there`);
    return;
  }
  repath(from, to);
  persist();
}

/** Puts a folder inside another ("" = back at the top), with everything in it. */
export function moveFolder(from: string, into: string): void {
  if (inFolder(into, from)) {
    toast("A folder can't go inside itself");
    return;
  }
  if (folderParent(from) === into) return;
  const siblings = songFolderNames(lib).filter((f) => folderParent(f) === into).map(folderLeaf);
  const to = joinFolder(into, freeFolderName(folderLeaf(from), siblings));
  repath(from, to);
  if (into) expanded.add(into);
  persist();
  renderLibrary();
  toast(into ? `Moved “${folderLeaf(from)}” into “${folderTitle(into)}”` : `Moved “${folderLeaf(from)}” to the top`);
}

/** Deletes a folder, its subfolders and every song in them (they leave every playlist too), after asking. */
export async function deleteFolderAndSongs(path: string): Promise<void> {
  const songs = lib.songs.filter((s) => inFolder(s.folder, path) && isSong(s));
  if (!songs.length) return deleteFolder(path);
  const subs = songFolderNames(lib).filter((f) => f !== path && inFolder(f, path)).length;
  const ok = await deleteSongs(
    songs,
    `Delete the folder “${folderLeaf(path)}”${subs ? ` with its ${plural(subs, "folder")}` : ""} and ${plural(songs.length, "song")}? They will also leave every playlist. This can't be undone.`,
  );
  if (ok) deleteFolder(path);
}

/** Removes a folder and its subfolders; their songs stay, moved up to the folder above (or out of any folder). */
export function deleteFolder(path: string): void {
  const parent = folderParent(path);
  const songs = lib.songs.filter((s) => inFolder(s.folder, path));
  lib.songFolders = lib.songFolders.filter((f) => !inFolder(f, path));
  for (const s of songs) {
    if (parent) s.folder = parent;
    else delete s.folder;
  }
  if (inFolder(ui.songFolder, path)) ui.songFolder = parent;
  persist();
  renderLibrary();
  const n = songs.length;
  const where = parent ? `in “${folderLeaf(parent)}”` : "in Songs";
  toast(n ? `Removed the folder “${folderLeaf(path)}”; ${n === 1 ? "its song is" : `its ${n} songs are`} still ${where}` : `Removed the folder “${folderLeaf(path)}”`);
}

/** Files songs in a folder ("" takes them out of any folder). */
export function moveToFolder(ids: string[], folder: string): void {
  if (folder) ensureFolder(folder);
  const moved = lib.songs.filter((s) => ids.includes(s.id) && (s.folder ?? "") !== folder);
  if (!moved.length) return;
  for (const s of moved) {
    if (folder) s.folder = folder;
    else delete s.folder;
  }
  persist();
  renderLibrary();
  const what = moved.length === 1 ? `“${moved[0].title}”` : plural(moved.length, "song");
  toast(folder ? `Moved ${what} to “${folderTitle(folder)}”` : `Took ${what} out of its folder`);
}

export function renameFolderInPlace(path: string): void {
  expandTo(path);
  ui.renamingFolder = path;
  renderLibrary();
}

// ---------------------------------------------------------------- wiring

/** Folder rows, the new-folder button, and dragging songs onto folders. Called once from main.ts. */
export function initLibraryFolders(): void {
  $("btn-new-folder").addEventListener("click", () => newFolder());
  const side = $("song-folders");
  side.addEventListener("click", (e) => {
    const fold = (e.target as HTMLElement).closest<HTMLElement>("[data-fold]");
    if (fold) {
      // The arrow folds or unfolds; the rest of the row opens the folder.
      e.stopPropagation();
      const f = fold.dataset.fold!;
      if (expanded.has(f)) expanded.delete(f);
      else expanded.add(f);
      renderLibrary();
      return;
    }
    const row = (e.target as HTMLElement).closest<HTMLElement>("[data-folder]");
    if (row) openFolder(row.dataset.folder!);
  });
  side.addEventListener("dblclick", (e) => {
    const row = (e.target as HTMLElement).closest<HTMLElement>("[data-folder]");
    if (row) renameFolderInPlace(row.dataset.folder!);
  });
  // "Songs" shows every song again.
  document.querySelector('#bin-side [data-bin="songs"]')?.addEventListener("click", () => {
    ui.songFolder = "";
    renderLibrary();
  });
  initSongDrag();
  initFolderDrag();
  // F2 renames the selected song.
  $("library").addEventListener("keydown", (e) => {
    const li = (e.target as HTMLElement).closest<HTMLElement>("li[data-id]");
    if (li && e.target === li && e.key === "F2") {
      e.preventDefault();
      renameSongInPlace(li.dataset.id!);
    }
  });
}

/**
 * Drag a song from the Songs bin onto a folder in the list beside it to file it there, or onto
 * "Songs" to take it out of its folder. Pointer events, not HTML drag and drop (which file drops
 * switch off on Windows).
 */
function initSongDrag(): void {
  const host = $("library");
  let drag: { id: string; title: string; x: number; y: number; moved: boolean; ghost: HTMLElement | null; over: HTMLElement | null } | null = null;
  let swallowClick = false;

  const targetAt = (x: number, y: number): HTMLElement | null =>
    (document.elementFromPoint(x, y) as HTMLElement | null)?.closest<HTMLElement>('#song-folders [data-folder], #bin-side [data-bin="songs"], #playlist') ?? null;

  // Over the playlist: a line where the song will go, between rows.
  const line = document.createElement("div");
  line.className = "pl-drop-line";
  const playlistIndexAt = (y: number): number => {
    const rows = [...$("playlist").querySelectorAll<HTMLElement>("li[data-i]")];
    for (const r of rows) {
      const b = r.getBoundingClientRect();
      if (y < b.top + b.height / 2) return Number(r.dataset.i);
    }
    return lib.playlist.length;
  };
  const showLine = (index: number | null): void => {
    if (index === null) return line.remove();
    const host = $("playlist");
    const rows = [...host.querySelectorAll<HTMLElement>("li[data-i]")];
    const row = rows.find((r) => Number(r.dataset.i) === index);
    const last = rows[rows.length - 1];
    line.style.top = `${(row ? row.offsetTop : last ? last.offsetTop + last.offsetHeight : 4) - 1}px`;
    if (!line.isConnected) host.append(line);
  };

  const stop = (): void => {
    line.remove();
    drag?.ghost?.remove();
    drag?.over?.classList.remove("drop-target");
    document.body.classList.remove("song-dragging");
    drag = null;
  };

  host.addEventListener("pointerdown", (e) => {
    const t = e.target as HTMLElement;
    const li = t.closest<HTMLElement>("li.song[data-id]");
    if (e.button !== 0 || !li || t.closest("button")) return;
    const song = lib.songs.find((s) => s.id === li.dataset.id);
    if (song) drag = { id: song.id, title: song.title, x: e.clientX, y: e.clientY, moved: false, ghost: null, over: null };
  });
  window.addEventListener("pointermove", (e) => {
    const d = drag;
    if (!d) return;
    if (!d.moved) {
      if (Math.hypot(e.clientX - d.x, e.clientY - d.y) < 5) return;
      d.moved = true;
      d.ghost = document.createElement("div");
      d.ghost.className = "drag-ghost";
      d.ghost.textContent = `♪ ${d.title}`;
      d.ghost.title = "Drop on the playlist to add it, or on a folder to file it";
      document.body.append(d.ghost);
      document.body.classList.add("song-dragging");
    }
    e.preventDefault();
    d.ghost!.style.transform = `translate(${e.clientX + 12}px, ${e.clientY + 10}px)`;
    const over = targetAt(e.clientX, e.clientY);
    if (over !== d.over) {
      d.over?.classList.remove("drop-target");
      if (over?.id !== "playlist") over?.classList.add("drop-target");
      d.over = over;
    }
    showLine(over?.id === "playlist" ? playlistIndexAt(e.clientY) : null);
  });
  window.addEventListener("pointerup", (e) => {
    const d = drag;
    if (!d?.moved) return void (drag = null);
    const over = targetAt(e.clientX, e.clientY);
    stop();
    swallowClick = true;
    window.setTimeout(() => (swallowClick = false), 0);
    if (over?.id === "playlist") {
      const song = lib.songs.find((s) => s.id === d.id);
      addToPlaylist(d.id, playlistIndexAt(e.clientY));
      if (song) toast(`Added “${song.title}” to the playlist`);
    } else if (over) moveToFolder([d.id], over.dataset.folder ?? "");
  });
  window.addEventListener("pointercancel", stop);
  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && drag?.moved) stop();
  });
  // The release would also click a row (selecting a song or switching folders).
  for (const el of [host, $("bin-side")])
    el.addEventListener(
      "click",
      (e) => {
        if (!swallowClick) return;
        e.stopPropagation();
        e.preventDefault();
      },
      true,
    );
}

/**
 * Drag a folder onto another folder to put it inside, or onto "Songs" to bring it back to the top.
 */
function initFolderDrag(): void {
  const side = $("song-folders");
  let drag: { path: string; x: number; y: number; moved: boolean; ghost: HTMLElement | null; over: HTMLElement | null } | null = null;
  let swallowClick = false;
  const targetAt = (x: number, y: number): HTMLElement | null =>
    (document.elementFromPoint(x, y) as HTMLElement | null)?.closest<HTMLElement>('#song-folders [data-folder], #bin-side [data-bin="songs"]') ?? null;
  const stop = (): void => {
    drag?.ghost?.remove();
    drag?.over?.classList.remove("drop-target");
    document.body.classList.remove("song-dragging");
    drag = null;
  };
  side.addEventListener("pointerdown", (e) => {
    const t = e.target as HTMLElement;
    const row = t.closest<HTMLElement>("[data-folder]");
    if (e.button !== 0 || !row || t.closest("[data-fold], input")) return;
    drag = { path: row.dataset.folder!, x: e.clientX, y: e.clientY, moved: false, ghost: null, over: null };
  });
  window.addEventListener("pointermove", (e) => {
    const d = drag;
    if (!d) return;
    if (!d.moved) {
      if (Math.hypot(e.clientX - d.x, e.clientY - d.y) < 5) return;
      d.moved = true;
      d.ghost = document.createElement("div");
      d.ghost.className = "drag-ghost";
      d.ghost.textContent = `📁 ${folderLeaf(d.path)}`;
      document.body.append(d.ghost);
      document.body.classList.add("song-dragging");
    }
    e.preventDefault();
    d.ghost!.style.transform = `translate(${e.clientX + 12}px, ${e.clientY + 10}px)`;
    let over = targetAt(e.clientX, e.clientY);
    // Not into itself or one of its own subfolders.
    if (over?.dataset.folder && inFolder(over.dataset.folder, d.path)) over = null;
    if (over !== d.over) {
      d.over?.classList.remove("drop-target");
      over?.classList.add("drop-target");
      d.over = over;
    }
  });
  window.addEventListener("pointerup", () => {
    const d = drag;
    if (!d?.moved) return void (drag = null);
    const over = d.over;
    stop();
    swallowClick = true;
    window.setTimeout(() => (swallowClick = false), 0);
    if (over) moveFolder(d.path, over.dataset.folder ?? "");
  });
  window.addEventListener("pointercancel", stop);
  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && drag?.moved) stop();
  });
  $("bin-side").addEventListener(
    "click",
    (e) => {
      if (!swallowClick) return;
      e.stopPropagation();
      e.preventDefault();
    },
    true,
  );
}
