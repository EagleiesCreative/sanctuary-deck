// ---------------------------------------------------------------- macros: one button, several actions

import { hydrateIcons, icon } from "../shared/icons";
import { describeAction } from "../shared/macros";
import { pauseCountdown, resetCountdown, startCountdown } from "../shared/countdown";
import { uid } from "../shared/store";
import { SECTION_COLORS, type Macro, type MacroAction } from "../shared/types";
import { musicPlay, musicStop, stopCue } from "./audio";
import { renderCountdowns } from "./countdowns";
import { $, delegate, esc, toast } from "./dom";
import { push } from "./frame";
import { clearAll, clearProps, clearSlide, goLive, toggleBlackout } from "./navigation";
import { setOverlay } from "./overlays";
import { renderPlaylist } from "./show-view";
import { lib, live, persist, songOf, ui, warnUnexpected } from "./state";

// ---- running

/** > 0 while a macro runs, so a macro that goes live on an item doesn't set off that item's own macro. */
let running = 0;
export const macroRunning = (): boolean => running > 0;

function runAction(a: MacroAction): void {
  switch (a.do) {
    case "music":
      if (a.op === "play") void musicPlay(a.playlistId);
      else musicStop();
      return;
    case "countdown": {
      const i = lib.countdowns.findIndex((c) => c.id === a.id);
      if (i < 0) return;
      const c = lib.countdowns[i];
      const now = Date.now();
      lib.countdowns[i] = a.op === "start" ? startCountdown(c, now) : a.op === "pause" ? pauseCountdown(c, now) : resetCountdown(c, now);
      persist();
      renderCountdowns();
      return;
    }
    case "overlay":
      setOverlay(a.id, a.on);
      return;
    case "lowerThird":
      ui.lowerThird = { ...ui.lowerThird, visible: a.on && !!ui.lowerThird.text };
      return;
    case "message":
      ui.message = a.text;
      return;
    case "clear":
      if (a.what === "slide") clearSlide();
      else if (a.what === "props") clearProps();
      else clearAll();
      return;
    case "blackout":
      if (live.blackout !== a.on) toggleBlackout();
      return;
    case "goLive": {
      const i = lib.playlist.findIndex((p) => p.id === a.itemId);
      if (i >= 0) goLive(i, 0);
      return;
    }
    case "stopCue":
      stopCue();
      return;
  }
}

/** Runs every action in order. One failing action doesn't stop the rest. */
export function runMacro(m: Macro, quiet = false): void {
  running++;
  try {
    for (const a of m.actions) {
      try {
        runAction(a);
      } catch (err) {
        warnUnexpected(err);
      }
    }
  } finally {
    running--;
  }
  push();
  if (!quiet) toast(`Ran “${m.name}”`);
}

/** A playlist item's macro, run when the item is entered from another item. */
export function runItemMacro(item: number): void {
  if (running) return;
  const id = lib.playlist[item]?.macroId;
  const m = lib.macros.find((x) => x.id === id);
  if (m) runMacro(m);
}

// ---- strip

export function renderMacroStrip(): void {
  $("macro-strip").hidden = !lib.macros.length;
  $("macro-buttons").innerHTML = lib.macros
    .map(
      (m) =>
        `<button class="btn quiet macro-btn" data-act="run" data-id="${esc(m.id)}" style="--c:${esc(m.color)}" title="${esc(
          m.actions.map((a) => describeAction(a, lib)).join("\n") || "No actions yet",
        )}">${esc(m.name)}</button>`,
    )
    .join("");
}

// ---- item macro picker

let pickerFor = -1;

function closePicker(): void {
  $("macro-picker").hidden = true;
  pickerFor = -1;
}

/** A small menu next to a playlist row's ⚡ button: None, or one of the macros. */
export function openItemMacroPicker(item: number, anchor: HTMLElement): void {
  const menu = $("macro-picker");
  if (pickerFor === item && !menu.hidden) return closePicker();
  pickerFor = item;
  const current = lib.playlist[item]?.macroId;
  const title = songOf(lib.playlist[item]?.songId)?.title ?? "this item";
  menu.innerHTML =
    `<div class="mp-head faint">When “${esc(title)}” goes live, run:</div>` +
    [{ id: "", name: "Nothing", color: "transparent" }, ...lib.macros]
      .map((m) => `<button data-act="pick" data-id="${esc(m.id)}" aria-pressed="${(current ?? "") === m.id}"><span class="dot" style="background:${esc(m.color)}"></span>${esc(m.name)}</button>`)
      .join("") +
    (lib.macros.length ? "" : `<div class="faint mp-head">Make macros in Show ▸ Macros…</div>`);
  const r = anchor.getBoundingClientRect();
  menu.style.left = `${Math.round(r.left)}px`;
  menu.style.top = `${Math.round(r.bottom + 4)}px`;
  menu.hidden = false;
}

// ---- editor dialog

let draft: Macro[] = [];
let sel = 0;

const ACTION_TYPES: [MacroAction["do"], string][] = [
  ["music", "Music"],
  ["countdown", "Countdown"],
  ["overlay", "Overlay"],
  ["lowerThird", "Lower third"],
  ["message", "Stage message"],
  ["clear", "Clear"],
  ["blackout", "Blackout"],
  ["goLive", "Go live"],
  ["stopCue", "Stop slide audio"],
];

function defaultAction(type: MacroAction["do"]): MacroAction {
  switch (type) {
    case "music":
      return lib.musicPlaylists[0] ? { do: "music", op: "play", playlistId: lib.musicPlaylists[0].id } : { do: "music", op: "stop" };
    case "countdown":
      return { do: "countdown", id: lib.countdowns[0]?.id ?? "", op: "start" };
    case "overlay":
      return { do: "overlay", id: lib.overlays[0]?.id ?? "", on: true };
    case "lowerThird":
      return { do: "lowerThird", on: false };
    case "message":
      return { do: "message", text: "" };
    case "clear":
      return { do: "clear", what: "all" };
    case "blackout":
      return { do: "blackout", on: false };
    case "goLive":
      return { do: "goLive", itemId: lib.playlist.find((p) => p.songId)?.id ?? "" };
    case "stopCue":
      return { do: "stopCue" };
  }
}

const opt = (value: string, label: string, current: string): string =>
  `<option value="${esc(value)}"${value === current ? " selected" : ""}>${esc(label)}</option>`;
const select = (field: string, options: string, label: string): string => `<select data-field="${field}" aria-label="${esc(label)}">${options}</select>`;

/** The fields after an action's type select. */
function actionFields(a: MacroAction): string {
  switch (a.do) {
    case "music":
      return (
        select("op", opt("play", "Play", a.op) + opt("stop", "Fade out", a.op), "Music action") +
        (a.op === "play"
          ? select("playlistId", lib.musicPlaylists.map((p) => opt(p.id, p.name, a.playlistId ?? "")).join("") || opt("", "No music playlists", ""), "Music playlist")
          : "")
      );
    case "countdown":
      return (
        select("op", opt("start", "Start", a.op) + opt("pause", "Pause", a.op) + opt("reset", "Reset", a.op), "Countdown action") +
        select("id", lib.countdowns.map((c) => opt(c.id, c.name, a.id)).join("") || opt("", "No countdowns", ""), "Countdown")
      );
    case "overlay":
      return (
        select("on", opt("true", "Show", String(a.on)) + opt("false", "Hide", String(a.on)), "Show or hide") +
        select("id", lib.overlays.map((o) => opt(o.id, o.name, a.id)).join("") || opt("", "No overlays", ""), "Overlay")
      );
    case "lowerThird":
    case "blackout":
      return select("on", opt("true", a.do === "blackout" ? "On" : "Show", String(a.on)) + opt("false", a.do === "blackout" ? "Off" : "Hide", String(a.on)), "On or off");
    case "message":
      return `<input data-field="text" value="${esc(a.text)}" placeholder="Empty clears it" aria-label="Stage message" />`;
    case "clear":
      return select("what", opt("all", "Everything", a.what) + opt("slide", "Slide", a.what) + opt("props", "Props", a.what), "What to clear");
    case "goLive":
      return select(
        "itemId",
        lib.playlist
          .filter((p) => p.songId)
          .map((p) => opt(p.id, songOf(p.songId)?.title ?? "(missing)", a.itemId))
          .join("") || opt("", "Playlist is empty", ""),
        "Playlist item",
      );
    case "stopCue":
      return "";
  }
}

function renderDialog(): void {
  sel = Math.min(sel, Math.max(0, draft.length - 1));
  $("md-list").innerHTML =
    draft
      .map((m, i) => `<li data-act="sel" data-i="${i}" class="${i === sel ? "on" : ""}" tabindex="0" role="button"><span class="dot" style="background:${esc(m.color)}"></span>${esc(m.name)}</li>`)
      .join("") || `<li class="faint">No macros yet.</li>`;
  const m = draft[sel];
  $("md-edit").hidden = !m;
  $<HTMLButtonElement>("md-remove").disabled = !m;
  if (!m) return;
  $<HTMLInputElement>("md-name").value = m.name;
  $("md-colors").innerHTML = SECTION_COLORS.map(
    (c) => `<button type="button" class="swatch" data-act="color" data-c="${c}" style="background:${c}" aria-pressed="${c === m.color}" aria-label="Colour ${c}"></button>`,
  ).join("");
  $("md-actions").innerHTML =
    m.actions
      .map(
        (a, i) => `<li data-i="${i}">
          <span class="md-n faint">${i + 1}</span>
          ${select("type", ACTION_TYPES.map(([v, label]) => opt(v, label, a.do)).join(""), "Action")}
          ${actionFields(a)}
          <span class="grow"></span>
          <button type="button" class="btn icon quiet" data-act="up" data-i="${i}" aria-label="Move up">${icon("up", 11)}</button>
          <button type="button" class="btn icon quiet" data-act="down" data-i="${i}" aria-label="Move down">${icon("down", 11)}</button>
          <button type="button" class="btn icon quiet" data-act="del" data-i="${i}" aria-label="Remove action">${icon("x", 10)}</button>
        </li>`,
      )
      .join("") || `<li class="faint">Add what this button should do.</li>`;
  hydrateIcons($("md-actions"));
}

export function openMacros(): void {
  draft = JSON.parse(JSON.stringify(lib.macros)) as Macro[];
  sel = 0;
  renderDialog();
  const dlg = $<HTMLDialogElement>("macro-dlg");
  if (!dlg.open) dlg.showModal();
}

function saveMacros(): void {
  const removed = new Set(lib.macros.map((m) => m.id).filter((id) => !draft.some((m) => m.id === id)));
  lib.macros = draft.map((m) => ({ ...m, name: m.name.trim() || "Macro" }));
  // A deleted macro is taken off every playlist item that ran it.
  for (const p of lib.playlist) if (p.macroId && removed.has(p.macroId)) delete p.macroId;
  persist();
  renderMacroStrip();
  renderPlaylist();
  $<HTMLDialogElement>("macro-dlg").close();
}

/** Wires this module's controls. Called once from main.ts. */
export function initMacros(): void {
  delegate($("macro-buttons"), "click", (act, el) => {
    const m = lib.macros.find((x) => x.id === el.dataset.id);
    if (act === "run" && m) runMacro(m);
  });
  delegate($("macro-picker"), "click", (act, el) => {
    const item = lib.playlist[pickerFor];
    if (act !== "pick" || !item) return;
    if (el.dataset.id) item.macroId = el.dataset.id;
    else delete item.macroId;
    persist();
    closePicker();
    renderPlaylist();
  });
  document.addEventListener("mousedown", (e) => {
    const t = e.target as HTMLElement;
    if (!$("macro-picker").hidden && !t.closest("#macro-picker, [data-act='macro']")) closePicker();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !$("macro-picker").hidden) closePicker();
  });

  // dialog
  delegate($("md-list"), "click", (act, el) => {
    if (act === "sel") {
      sel = Number(el.dataset.i);
      renderDialog();
    }
  });
  $("md-add").addEventListener("click", () => {
    draft.push({ id: uid(), name: `Macro ${draft.length + 1}`, color: SECTION_COLORS[draft.length % SECTION_COLORS.length], actions: [] });
    sel = draft.length - 1;
    renderDialog();
    $<HTMLInputElement>("md-name").select();
  });
  $("md-remove").addEventListener("click", () => {
    draft.splice(sel, 1);
    renderDialog();
  });
  $("md-name").addEventListener("input", (e) => {
    const m = draft[sel];
    if (m) m.name = (e.target as HTMLInputElement).value;
    const li = $("md-list").querySelectorAll("li")[sel];
    if (li && m) li.lastChild!.textContent = m.name;
  });
  delegate($("md-colors"), "click", (act, el) => {
    const m = draft[sel];
    if (act === "color" && m) {
      m.color = el.dataset.c!;
      renderDialog();
    }
  });
  $("md-add-action").addEventListener("click", () => {
    const m = draft[sel];
    if (!m) return;
    m.actions.push(defaultAction("music"));
    renderDialog();
  });
  delegate($("md-actions"), "click", (act, el) => {
    const m = draft[sel];
    const i = Number(el.dataset.i);
    if (!m) return;
    if (act === "del") m.actions.splice(i, 1);
    else if (act === "up" && i > 0) [m.actions[i - 1], m.actions[i]] = [m.actions[i], m.actions[i - 1]];
    else if (act === "down" && i < m.actions.length - 1) [m.actions[i + 1], m.actions[i]] = [m.actions[i], m.actions[i + 1]];
    else return;
    renderDialog();
  });
  $("md-actions").addEventListener("change", (e) => {
    const input = e.target as HTMLInputElement | HTMLSelectElement;
    const m = draft[sel];
    const i = Number(input.closest<HTMLElement>("li")?.dataset.i);
    const field = input.dataset.field;
    if (!m || !field || !m.actions[i]) return;
    if (field === "type") m.actions[i] = defaultAction(input.value as MacroAction["do"]);
    else {
      const value: unknown = field === "on" ? input.value === "true" : input.value;
      const next = { ...m.actions[i], [field]: value } as MacroAction;
      // Switching music to "Play" needs a playlist.
      if (next.do === "music" && next.op === "play" && !next.playlistId) next.playlistId = lib.musicPlaylists[0]?.id;
      m.actions[i] = next;
    }
    renderDialog();
  });
  $("md-save").addEventListener("click", saveMacros);
  $("md-cancel").addEventListener("click", () => $<HTMLDialogElement>("macro-dlg").close());
}
