// ---------------------------------------------------------------- shared library folder

// When Preferences ▸ Library names a folder, the songs, services and look live there as one file
// each (src-tauri/src/shared.rs), and a sync app (Google Drive, Dropbox, OneDrive) moves them
// between computers. This module writes what changed after every save, takes in other computers'
// changes, and shows conflicts. It never pushes to the outputs: what's on screen only changes
// when the operator moves.
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { ask } from "@tauri-apps/plugin-dialog";
import { saveLibrary, uid } from "../shared/store";
import { applyIncoming, canonical, changedFiles, describeCopy, keyOf, parseKey, sharedFiles, type ItemKind } from "../shared/sync-diff";
import { $, esc, plural, toast } from "./dom";
import { renderLibrary } from "./library";
import { bindActiveService } from "./services";
import { renderNow, renderPlaylist, renderStack, openPrefs } from "./show-view";
import { lib, live, liveItems, liveSong, mediaPaths, ui } from "./state";
import { fileKey, mediaFolderIndex } from "./media-folder";

const FOLDER_KEY = "stagecast.shared.folder";
/** The folder this computer has already joined; joining for the first time merges, later opens follow the folder. */
const JOINED_KEY = "stagecast.shared.joined";

interface ItemFile {
  kind: ItemKind;
  id: string;
  json: string;
  hash: string;
}
interface ConflictFile {
  kind: ItemKind;
  id: string;
  file: string;
  json: string;
  modifiedSecs: number;
}
type WriteResult = { result: "written"; hash: string } | { result: "conflict"; theirsJson: string | null; theirsHash: string | null; copyFile: string };

type Status = "off" | "ok" | "saving" | "offline" | "error";
let folder = "";
let status: Status = "off";
let errorText = "";
/** What the folder holds as far as this computer knows (canonical JSON by key). */
let last = new Map<string, string>();
/** The content hash each file had when this computer last read or wrote it. */
const hashes = new Map<string, string>();
/** Changes waiting to be written (null = remove), one write in flight per file. */
const queue = new Map<string, string | null>();
const inFlight = new Set<string>();
let conflicts: ConflictFile[] = [];
let retryTimer = 0;
/** When another computer's change last arrived, shown in the status line. */
let lastIncoming = 0;
/** Names of items changed elsewhere, gathered for one quiet note instead of one per file. */
const arrived = new Set<string>();
let arrivedTimer = 0;

/** Tells the operator, once per burst, that someone else's edits arrived (e.g. from home). */
function noteArrival(name: string): void {
  arrived.add(name);
  lastIncoming = Date.now();
  window.clearTimeout(arrivedTimer);
  arrivedTimer = window.setTimeout(() => {
    const names = [...arrived];
    arrived.clear();
    const shown = names.slice(0, 3).map((n) => `“${n}”`).join(", ");
    toast(`Updated from another computer: ${shown}${names.length > 3 ? ` and ${names.length - 3} more` : ""}`);
    renderStatus();
  }, 1500);
}

const storageGet = (key: string): string => {
  try {
    return localStorage.getItem(key) ?? "";
  } catch {
    return "";
  }
};
const storageSet = (key: string, value: string): void => {
  try {
    if (value) localStorage.setItem(key, value);
    else localStorage.removeItem(key);
  } catch {
    /* kept for this session */
  }
};

export const sharing = (): boolean => status !== "off";

// ---- status line

function renderStatus(): void {
  const el = $("sync-status");
  el.hidden = status === "off";
  if (status === "off") return;
  const pending = queue.size + inFlight.size > 0;
  const text =
    status === "error"
      ? `Shared folder: ${errorText}`
      : status === "offline"
        ? "Shared · folder offline"
        : pending || status === "saving"
          ? "Shared · saving…"
          : lastIncoming
            ? `Shared · up to date · last update ${new Date(lastIncoming).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`
            : "Shared · up to date";
  el.innerHTML = `<button class="sync-line${status === "error" || status === "offline" ? " warn" : ""}" data-act="sync-prefs" title="${esc(folder)}">${esc(text)}</button>${
    conflicts.length ? `<button class="sync-conflicts" data-act="sync-conflicts">${plural(conflicts.length, "conflict")} ›</button>` : ""
  }`;
}

// ---- applying the folder to the library

/** After the library changed underneath: keep the shown service bound, the live item found, and save locally. */
function afterIncoming(liveItemId: string | undefined): void {
  bindActiveService();
  if (liveItemId) {
    const at = liveItems().findIndex((p) => p.id === liveItemId);
    if (at >= 0) live.item = at;
  }
  // Keep Preferences showing the shared look.
  try {
    localStorage.setItem("stagecast.theme", JSON.stringify(lib.theme));
  } catch {
    /* Preferences shows the old look until it reloads */
  }
  saveLibrary(lib);
  renderLibrary();
  renderPlaylist();
  renderStack();
  renderNow();
  void checkMedia();
}

/** Applies one item from the folder; the song on air is held as it was (see live.held). */
function take(kind: ItemKind, id: string, json: string | null): boolean {
  const onAir = liveSong();
  if (kind === "song" && onAir && onAir.id === id && !live.held) live.held = structuredClone(onAir);
  return applyIncoming(lib, kind, id, json);
}

function remember(key: string, json: string | null, hash: string | null): void {
  if (json === null) last.delete(key);
  else last.set(key, canonical(json));
  if (hash) hashes.set(key, hash);
  else hashes.delete(key);
}

// ---- media files on this computer

const fileName = (p: string): string => p.split(/[\\/]/).pop()?.toLowerCase() ?? p;

/**
 * Finds the pictures and videos the songs name that aren't on this computer, and a local file with
 * the same name for each where there is one (from this computer's media library).
 */
export async function checkMedia(): Promise<void> {
  const paths = new Set<string>();
  for (const s of lib.songs) {
    for (const bg of [s.bg, ...s.slides.map((sl) => sl.bg)]) if (bg && "path" in bg) paths.add(bg.path);
    for (const sl of s.slides) if (sl.audio) paths.add(sl.audio.path);
  }
  const list = [...paths];
  if (!list.length) {
    mediaPaths.alias.clear();
    mediaPaths.missing.clear();
    return;
  }
  let exists: boolean[];
  try {
    exists = await invoke<boolean[]>("paths_exist", { paths: list });
  } catch {
    return;
  }
  const missingHere = list.filter((_, i) => !exists[i]);
  // The team media folder is only read when something is actually missing.
  const team = missingHere.length ? await mediaFolderIndex(true) : new Map<string, string>();
  mediaPaths.alias.clear();
  mediaPaths.missing.clear();
  for (const p of missingHere) {
    const same = team.get(fileKey(p)) ?? lib.media.find((m) => fileName(m.path) === fileName(p))?.path;
    if (same) mediaPaths.alias.set(p, same);
    else mediaPaths.missing.add(p);
  }
  renderStack();
}

// ---- writing

export function syncChanges(): void {
  if (status === "off" || status === "error") return;
  const now = sharedFiles(lib);
  const { write, remove } = changedFiles(now, last);
  for (const [k, json] of write) queue.set(k, json);
  for (const k of remove) queue.set(k, null);
  last = now;
  pump();
}

function pump(): void {
  for (const key of [...queue.keys()]) if (!inFlight.has(key)) void send(key);
  renderStatus();
}

async function send(key: string): Promise<void> {
  if (!queue.has(key)) return;
  const content = queue.get(key) ?? null;
  queue.delete(key);
  inFlight.add(key);
  const { kind, id } = parseKey(key);
  const base = hashes.get(key) ?? null;
  try {
    const r =
      content === null
        ? await invoke<WriteResult>("shared_delete", { kind, id, base })
        : await invoke<WriteResult>("shared_write", { kind, id, json: content, base });
    if (status === "offline" || status === "saving") status = "ok";
    if (r.result === "written") {
      if (content === null) hashes.delete(key);
      else hashes.set(key, r.hash);
    } else {
      // Someone else changed it first: theirs stays the item, ours was kept as a copy.
      const liveItemId = liveItems()[live.item]?.id;
      if (r.theirsJson !== null && take(kind, id, r.theirsJson)) remember(key, r.theirsJson, r.theirsHash);
      else remember(key, null, null);
      afterIncoming(liveItemId);
      const title = titleOf(kind, content ?? r.theirsJson);
      toast(`“${title}” was also changed on another computer. Both versions are kept.`);
    }
  } catch (err) {
    // The folder may be offline (Drive quit, network share gone): try again shortly.
    if (!queue.has(key)) queue.set(key, content);
    status = "offline";
    console.warn("shared folder write failed", err);
    window.clearTimeout(retryTimer);
    retryTimer = window.setTimeout(pump, 5000);
  } finally {
    inFlight.delete(key);
    if (queue.has(key) && status !== "offline") void send(key);
    renderStatus();
  }
}

function titleOf(kind: ItemKind, json: string | null): string {
  if (kind === "look") return "Text look";
  try {
    const v = JSON.parse(json ?? "{}") as { title?: string; name?: string };
    return v.title ?? v.name ?? "an item";
  } catch {
    return "an item";
  }
}

// ---- opening the folder

/** Opens the folder named in Preferences (or stops sharing when there is none). */
export async function initSync(): Promise<void> {
  folder = storageGet(FOLDER_KEY);
  queue.clear();
  conflicts = [];
  if (!folder) {
    status = "off";
    void invoke("shared_close").catch(() => undefined);
    renderStatus();
    return;
  }
  let snap: { items: ItemFile[]; conflicts: ConflictFile[] };
  try {
    snap = await invoke<{ items: ItemFile[]; conflicts: ConflictFile[] }>("shared_open", { path: folder });
  } catch (err) {
    status = "error";
    errorText = String(err);
    renderStatus();
    toast(`The shared library folder could not be opened: ${String(err)}`);
    return;
  }
  const firstJoin = storageGet(JOINED_KEY) !== folder;
  hashes.clear();
  last = new Map();
  const liveItemId = liveItems()[live.item]?.id;
  if (!snap.items.length) {
    // A new, empty folder: this computer's library goes in.
    const ok = !lib.songs.length || (await ask("Put this computer's songs, services and text look into the shared folder?", { title: "Shared library", kind: "info" }));
    if (!ok) {
      storageSet(FOLDER_KEY, "");
      status = "off";
      void invoke("shared_close").catch(() => undefined);
      renderStatus();
      return;
    }
  } else {
    // The folder already has a library. Joining for the first time keeps this computer's own
    // songs and services too (they're added to the folder); after that the folder decides, so
    // something deleted elsewhere doesn't come back.
    const mineSongs = firstJoin ? lib.songs.filter((s) => !snap.items.some((i) => i.kind === "song" && i.id === s.id)) : [];
    const mineServices = firstJoin ? lib.services.filter((s) => !snap.items.some((i) => i.kind === "service" && i.id === s.id)) : [];
    const keepShown = lib.playlist;
    const onAir = liveSong();
    if (onAir && !live.held) live.held = structuredClone(onAir);
    lib.songs = [];
    // A service that stays keeps its items array (lib.playlist may be it).
    lib.services = lib.services.filter((s) => snap.items.some((i) => i.kind === "service" && i.id === s.id));
    for (const item of snap.items) {
      if (take(item.kind, item.id, item.json)) remember(keyOf(item.kind, item.id), item.json, item.hash);
    }
    lib.songs.push(...mineSongs);
    lib.services.push(...mineServices);
    if (!lib.services.length) lib.services.push({ id: uid(), name: "Service", items: keepShown, updatedAt: Date.now() });
  }
  storageSet(JOINED_KEY, folder);
  conflicts = snap.conflicts;
  status = "ok";
  afterIncoming(liveItemId);
  syncChanges();
  if (firstJoin) toast(snap.items.length ? "Using the shared library" : "Your library is now in the shared folder");
}

// ---- conflicts dialog

function renderConflicts(): void {
  const host = $("cf-list");
  if (!conflicts.length) {
    host.innerHTML = `<p class="faint">No conflicts. Everything matches.</p>`;
    return;
  }
  host.innerHTML = conflicts
    .map((c, i) => {
      const who = describeCopy(c.file, c.modifiedSecs);
      const when = who.at.toLocaleString(undefined, { weekday: "short", hour: "2-digit", minute: "2-digit" });
      const from = who.machine ? `saved on ${esc(who.machine)}, ${esc(when)}` : `a copy made by the sync app, ${esc(when)}`;
      const kindName = c.kind === "song" ? "Song" : c.kind === "service" ? "Service" : "Text look";
      return `<li class="cf-item">
        <div><b>${esc(titleOf(c.kind, c.json))}</b> <span class="faint">${kindName} · other version ${from}</span></div>
        <div class="row">
          <button class="btn" data-act="cf-keep" data-i="${i}" title="Keep the version in the library; discard the other one">Keep current</button>
          <button class="btn" data-act="cf-use" data-i="${i}" title="Replace the library version with the other one">Use other</button>
          ${c.kind === "look" ? "" : `<button class="btn" data-act="cf-both" data-i="${i}" title="Keep both; the other one is added as a copy">Keep both</button>`}
        </div>
      </li>`;
    })
    .join("");
}

async function resolve(i: number, choice: "keepItem" | "useCopy" | "keepBoth"): Promise<void> {
  const c = conflicts[i];
  if (!c) return;
  try {
    conflicts = await invoke<ConflictFile[]>("shared_resolve", { kind: c.kind, file: c.file, choice, newId: choice === "keepBoth" ? uid() : null });
  } catch (err) {
    toast(`Could not settle the conflict: ${String(err)}`);
    return;
  }
  // The folder changed on this computer's say-so; read it back so the library matches.
  if (choice !== "keepItem") await initSync();
  renderConflicts();
  renderStatus();
}

// ---- wiring

/** Wires the status line, the conflicts dialog and the folder events. Called once from main.ts. */
export function initSyncUi(): void {
  $("sync-status").addEventListener("click", (e) => {
    const act = (e.target as HTMLElement).closest<HTMLElement>("[data-act]")?.dataset.act;
    if (act === "sync-prefs") openPrefs("library");
    else if (act === "sync-conflicts") {
      renderConflicts();
      $<HTMLDialogElement>("cf-dlg").showModal();
    }
  });
  $("cf-list").addEventListener("click", (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>("[data-act]");
    if (!b) return;
    const i = Number(b.dataset.i);
    if (b.dataset.act === "cf-keep") void resolve(i, "keepItem");
    else if (b.dataset.act === "cf-use") void resolve(i, "useCopy");
    else if (b.dataset.act === "cf-both") void resolve(i, "keepBoth");
  });
  $("cf-close").addEventListener("click", () => $<HTMLDialogElement>("cf-dlg").close());

  void listen<{ kind: ItemKind; id: string; json?: string; hash?: string; removed?: boolean }>("shared-changed", (e) => {
    if (!ui.booted || status === "off") return;
    const { kind, id } = e.payload;
    const key = keyOf(kind, id);
    // A write of ours is on its way: it will meet their version and keep both, so leave it.
    if (queue.has(key) || inFlight.has(key)) return;
    const liveItemId = liveItems()[live.item]?.id;
    const before = kind === "song" ? lib.songs.find((s) => s.id === id)?.title : kind === "service" ? lib.services.find((s) => s.id === id)?.name : "Text look";
    if (e.payload.removed) {
      take(kind, id, null);
      remember(key, null, null);
    } else if (e.payload.json && take(kind, id, e.payload.json)) {
      remember(key, e.payload.json, e.payload.hash ?? null);
    } else return;
    afterIncoming(liveItemId);
    // Generated items (scripture and media cues) come along with a service; only name what people edit.
    const song = kind === "song" ? lib.songs.find((s) => s.id === id) : undefined;
    if (kind !== "song" || !song?.kind || song.kind === "song") noteArrival(e.payload.removed ? `${before ?? "an item"} (removed)` : titleOf(kind, e.payload.json ?? null));
  });
  void listen<ConflictFile[]>("shared-conflicts", (e) => {
    conflicts = e.payload;
    renderStatus();
    if ($<HTMLDialogElement>("cf-dlg").open) renderConflicts();
  });
  void listen<string>("shared-status", (e) => {
    if (status === "off") return;
    if (e.payload === "offline") status = "offline";
    else {
      // Back online: read the folder again, then write anything that waited.
      status = "ok";
      void initSync();
    }
    renderStatus();
  });
  void listen<string>("shared-folder-changed", () => void initSync());
}
