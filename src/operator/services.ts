// ---------------------------------------------------------------- services

// The library keeps several running orders ("1 Dec Morning", "Christmas Eve"). Each computer picks
// one to show; `lib.playlist` is always that service's `items` array, so everything that edits the
// playlist edits the service. Switching services never changes what's on screen: the live item
// remembers its own service (live.serviceId).
import { exportBundle } from "./bundle";
import { ask } from "@tauri-apps/plugin-dialog";
import { uid } from "../shared/store";
import type { Service } from "../shared/types";
import { $, esc, plural } from "./dom";
import { lib, persist, ui } from "./state";
import { renderPlaylist, renderStack, renderNow } from "./show-view";
import { addSection } from "./playlist";
import { icon } from "../shared/icons";
import { openVariables } from "./variables";

const ACTIVE_KEY = "stagecast.service";
let activeId = "";
/** The shown service's items as last stamped, to notice edits (see stampActiveService). */
let stamped = "";
/** The open playlist's items folded away in the sidebar. */
let folded = false;

const fmtDate = (d?: string): string => (d ? new Date(`${d}T12:00:00`).toLocaleDateString(undefined, { day: "numeric", month: "short" }) : "");

/** Services in list order: dated ones by date, then undated ones by name. */
export function sortedServices(): Service[] {
  return [...lib.services].sort((a, b) => {
    if (a.date && b.date && a.date !== b.date) return a.date < b.date ? -1 : 1;
    if (!!a.date !== !!b.date) return a.date ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
}

/** The nearest service from today on, else the last dated one, else the first. */
function defaultService(): Service | undefined {
  const today = new Date().toISOString().slice(0, 10);
  const list = sortedServices();
  return list.find((s) => s.date && s.date >= today) ?? [...list].reverse().find((s) => s.date) ?? list[0];
}

export function activeService(): Service | undefined {
  return lib.services.find((s) => s.id === activeId);
}

export const activeServiceId = (): string => activeId;

/**
 * Points `lib.playlist` at the shown service's items (after loading, or after the services
 * changed underneath, e.g. from another computer). Keeps the remembered choice when it still exists.
 */
export function bindActiveService(): void {
  if (!lib.services.length) lib.services.push({ id: uid(), name: "Service", items: lib.playlist, updatedAt: Date.now() });
  let saved = activeId;
  if (!saved) {
    try {
      saved = localStorage.getItem(ACTIVE_KEY) ?? "";
    } catch {
      /* no saved choice */
    }
  }
  const svc = lib.services.find((s) => s.id === saved) ?? defaultService() ?? lib.services[0];
  activeId = svc.id;
  lib.playlist = svc.items;
  stamped = JSON.stringify(svc.items);
  renderTitle();
}

/**
 * Called on every save: keeps the shown service holding `lib.playlist` (even if some code replaced
 * the array) and stamps `updatedAt` when its items changed.
 */
export function stampActiveService(): void {
  const svc = activeService();
  if (!svc) return;
  if (svc.items !== lib.playlist) svc.items = lib.playlist;
  const now = JSON.stringify(svc.items);
  if (now !== stamped) {
    stamped = now;
    svc.updatedAt = Date.now();
  }
}

export function switchService(id: string): void {
  const svc = lib.services.find((s) => s.id === id);
  if (!svc || id === activeId) return;
  stampActiveService();
  activeId = id;
  try {
    localStorage.setItem(ACTIVE_KEY, id);
  } catch {
    /* remembered for this session only */
  }
  lib.playlist = svc.items;
  stamped = JSON.stringify(svc.items);
  ui.selected = svc.items.findIndex((p) => p.songId);
  renderTitle();
  renderPlaylist();
  renderStack();
  renderNow();
}

/** The toolbar title (the shown playlist's name, which opens the playlist menu) and the sidebar's Playlists. */
export function renderTitle(): void {
  const svc = activeService();
  $("svc-pick").innerHTML = `${esc(svc?.name ?? "Playlist")}<span class="svc-caret" aria-hidden="true">▾</span>`;
  renderServiceTree();
}

/**
 * The sidebar's Playlists: one folder row per playlist. The open one holds its running order
 * (the #playlist list, moved under its row); clicking another opens it instead.
 */
export function renderServiceTree(): void {
  const list = $("playlist");
  const tree = $("pl-tree");
  tree.innerHTML = sortedServices()
    .map((s) => {
      const open = s.id === activeId;
      const meta = [fmtDate(s.date), open ? "" : String(s.items.filter((p) => p.songId).length)].filter(Boolean).join(" · ");
      const tools = open
        ? `<span class="pl-svc-tools">
            <button data-act="svc-section" title="Add a section" aria-label="Add a section">${icon("plus", 12)}</button>
            <button data-act="svc-more" title="Rename, change date or delete" aria-label="Playlist options" aria-haspopup="menu">${icon("more", 14)}</button>
          </span>`
        : "";
      return `<div class="pl-svc${open ? " open" : ""}${open && folded ? " folded" : ""}">
        <button class="pl-svc-row" data-act="svc-open" data-id="${esc(s.id)}" role="treeitem" aria-expanded="${open && !folded}" title="${open ? "Show or hide its items" : "Open this playlist"}">
          <span class="chev">${icon("chevron", 11)}</span>
          <span class="name">${esc(s.name)}</span>
          <span class="side-count">${esc(meta)}</span>
        </button>
        ${tools}
      </div>`;
    })
    .join("");
  // The running order has its own section under the playlists; folding no longer hides it.
  list.hidden = false;
}

// ---- menu

function closeMenu(): void {
  $("svc-menu").hidden = true;
}

function openMenu(anchor: HTMLElement = $("svc-pick")): void {
  const menu = $("svc-menu");
  if (!menu.hidden) return closeMenu();
  menu.innerHTML =
    sortedServices()
      .map(
        (s) =>
          `<button data-act="svc" data-id="${esc(s.id)}" aria-pressed="${s.id === activeId}"><span class="grow">${esc(s.name)}</span><span class="faint">${esc([fmtDate(s.date), plural(s.items.filter((p) => p.songId).length, "item")].filter(Boolean).join(" · "))}</span></button>`,
      )
      .join("") +
    `<div class="mp-sep"></div>
    <button data-act="svc-new">New playlist…</button>
    <button data-act="svc-rename">Rename or change date…</button>
    <button data-act="svc-vars">Variables…</button>
    <button data-act="svc-export">Export as Sanctuary Bundle…</button>
    <button data-act="svc-delete"${lib.services.length < 2 ? " disabled" : ""}>Delete this playlist…</button>`;
  const r = anchor.getBoundingClientRect();
  menu.style.left = `${Math.round(r.left)}px`;
  menu.style.top = `${Math.round(r.bottom + 4)}px`;
  menu.hidden = false;
}

// ---- new / rename dialog

let editingId = "";

/** The coming Sunday (or today if it is Sunday), as yyyy-mm-dd. */
function nextSunday(): string {
  const d = new Date();
  d.setDate(d.getDate() + ((7 - d.getDay()) % 7));
  return d.toISOString().slice(0, 10);
}

function openDialog(svc?: Service): void {
  editingId = svc?.id ?? "";
  $("svc-dlg-title").textContent = svc ? "Rename playlist" : "New playlist";
  $<HTMLInputElement>("svc-name").value = svc?.name ?? "";
  $<HTMLInputElement>("svc-date").value = svc ? (svc.date ?? "") : nextSunday();
  $<HTMLDialogElement>("svc-dlg").showModal();
  $<HTMLInputElement>("svc-name").focus();
}

function saveDialog(): void {
  const name = $<HTMLInputElement>("svc-name").value.trim() || "Playlist";
  const date = $<HTMLInputElement>("svc-date").value || undefined;
  const existing = lib.services.find((s) => s.id === editingId);
  if (existing) {
    existing.name = name;
    existing.date = date;
    existing.updatedAt = Date.now();
    persist();
    renderTitle();
  } else {
    const svc: Service = { id: uid(), name, date, items: [], updatedAt: Date.now() };
    lib.services.push(svc);
    persist();
    switchService(svc.id);
  }
  $<HTMLDialogElement>("svc-dlg").close();
}

async function deleteActive(): Promise<void> {
  const svc = activeService();
  if (!svc || lib.services.length < 2) return;
  const n = svc.items.filter((p) => p.songId).length;
  const ok = await ask(`Delete the playlist “${svc.name}”${n ? ` and its ${plural(n, "item")}` : ""}? The songs stay in the library.`, {
    title: "Delete playlist",
    kind: "warning",
  });
  if (!ok) return;
  lib.services = lib.services.filter((s) => s.id !== svc.id);
  activeId = "";
  try {
    localStorage.removeItem(ACTIVE_KEY);
  } catch {
    /* nothing remembered */
  }
  bindActiveService();
  persist();
  renderPlaylist();
  renderStack();
  renderNow();
}

/** Wires the service picker. Called once from main.ts. */
export function initServices(): void {
  $("svc-pick").addEventListener("click", (e) => {
    e.stopPropagation();
    openMenu();
  });
  $("svc-menu").addEventListener("click", (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>("button[data-act]");
    if (!b || b.disabled) return;
    closeMenu();
    if (b.dataset.act === "svc") switchService(b.dataset.id ?? "");
    else if (b.dataset.act === "svc-new") openDialog();
    else if (b.dataset.act === "svc-rename") openDialog(activeService());
    else if (b.dataset.act === "svc-vars") openVariables();
    else if (b.dataset.act === "svc-export") {
      const svc = activeService();
      if (svc) void exportBundle({ kind: "playlist", serviceId: svc.id });
    } else if (b.dataset.act === "svc-delete") void deleteActive();
  });
  document.addEventListener("click", (e) => {
    if (!(e.target as HTMLElement).closest("#svc-menu, #svc-pick, [data-act='svc-more']")) closeMenu();
  });
  $("btn-new-playlist").addEventListener("click", () => openDialog());
  $("pl-tree").addEventListener("click", (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>("button[data-act]");
    if (!b) return;
    if (b.dataset.act === "svc-open") {
      const id = b.dataset.id ?? "";
      if (id === activeId) folded = !folded;
      else folded = false;
      if (id === activeId) renderServiceTree();
      else switchService(id);
    } else if (b.dataset.act === "svc-section") {
      folded = false;
      renderServiceTree();
      addSection();
    } else if (b.dataset.act === "svc-more") {
      e.stopPropagation();
      openMenu(b);
    }
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") closeMenu();
  });
  $("svc-save").addEventListener("click", saveDialog);
  $("svc-cancel").addEventListener("click", () => $<HTMLDialogElement>("svc-dlg").close());
  $("svc-dlg").addEventListener("keydown", (e) => {
    if (e.key === "Enter" && (e.target as HTMLElement).tagName === "INPUT") {
      e.preventDefault();
      saveDialog();
    }
  });
}
