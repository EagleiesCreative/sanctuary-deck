// ---------------------------------------------------------------- playlist variables dialog

// Playlist ▸ Variables… lists every variable the open playlist's slides use (worship leader,
// copyright, who leads the prayer…) and sets its value for this playlist. Every box for a variable
// shows the value, on every slide; a blank value leaves each box showing its own text.
import { cleanVariables, varKey, variablesIn, type VariableUse } from "../shared/variables";
import type { Song } from "../shared/types";
import { $, esc, toast } from "./dom";
import { lib, persist, songOf } from "./state";
import { activeService } from "./services";
import { renderStack } from "./show-view";
import { push } from "./frame";

const dlg = (): HTMLDialogElement => $<HTMLDialogElement>("var-dlg");

/** The presentations in the open playlist, each once, in order. */
function playlistSongs(): Song[] {
  const seen = new Set<string>();
  const out: Song[] = [];
  for (const p of activeService()?.items ?? lib.playlist) {
    const song = songOf(p.songId);
    if (song && !seen.has(song.id)) {
      seen.add(song.id);
      out.push(song);
    }
  }
  return out;
}

const listNames = (names: string[]): string => (names.length > 3 ? `${names.slice(0, 3).join(", ")} and ${names.length - 3} more` : names.join(", "));

function rowHtml(use: VariableUse, value: string, i: number, unused: boolean): string {
  const shows = use.defaults.length === 1 ? use.defaults[0] : use.defaults.length ? "Each song's own text" : "";
  const hint = unused ? "Not on any slide in this playlist" : `In ${listNames(use.songs)}`;
  return `<div class="var-row">
    <label class="var-name" for="var-${i}">${esc(use.name)}</label>
    <textarea id="var-${i}" class="var-val" data-name="${esc(use.name)}" rows="${value.includes("\n") ? 2 : 1}" spellcheck="false" placeholder="${esc(shows.split("\n")[0])}">${esc(value)}</textarea>
    <span class="var-uses faint">${esc(hint)}</span>
  </div>`;
}

/** Opens the dialog for the playlist on show. */
export function openVariables(): void {
  const svc = activeService();
  if (!svc) return;
  const vars = svc.variables ?? {};
  const valueOf = (name: string): string => Object.entries(vars).find(([k]) => varKey(k) === varKey(name))?.[1] ?? "";
  const used = variablesIn(playlistSongs());
  const usedKeys = new Set(used.map((u) => varKey(u.name)));
  // Values kept from before (a song was taken out): still listed, so they can be cleared.
  const unused: VariableUse[] = Object.keys(vars)
    .filter((k) => !usedKeys.has(varKey(k)))
    .map((name) => ({ name, songs: [], defaults: [] }));
  $("var-heading").textContent = `Variables · ${svc.name}`;
  $("var-sub").textContent = used.length
    ? "Each value shows on every slide with that variable. Leave one blank to show each box's own text."
    : "No slide in this playlist has a variable yet. In the slide editor, select a text box and name a variable in Shape ▸ Variable.";
  $("var-list").innerHTML = [...used.map((u, i) => rowHtml(u, valueOf(u.name), i, false)), ...unused.map((u, i) => rowHtml(u, valueOf(u.name), used.length + i, true))].join("");
  $("var-list").hidden = !used.length && !unused.length;
  dlg().showModal();
  $("var-list").querySelector<HTMLTextAreaElement>("textarea")?.focus();
}

function save(): void {
  const svc = activeService();
  if (!svc) return dlg().close();
  const values: Record<string, string> = {};
  $("var-list")
    .querySelectorAll<HTMLTextAreaElement>("textarea[data-name]")
    .forEach((t) => (values[t.dataset.name!] = t.value));
  const next = cleanVariables(values);
  if (JSON.stringify(next ?? {}) !== JSON.stringify(svc.variables ?? {})) {
    if (next) svc.variables = next;
    else delete svc.variables;
    svc.updatedAt = Date.now();
    persist();
    renderStack();
    push();
    toast("Variables saved");
  }
  dlg().close();
}

/** Grows a value box to fit its lines (a copyright notice can take two). */
function fitRows(t: HTMLTextAreaElement): void {
  t.rows = Math.min(4, Math.max(1, t.value.split("\n").length));
}

/** Wires the dialog. Called once from main.ts. */
export function initVariables(): void {
  $("var-save").addEventListener("click", save);
  $("var-cancel").addEventListener("click", () => dlg().close());
  $("var-list").addEventListener("input", (e) => {
    const t = e.target as HTMLTextAreaElement;
    if (t.classList.contains("var-val")) fitRows(t);
  });
  dlg().addEventListener("keydown", (e) => {
    // Enter saves; Shift+Enter starts a second line.
    if (e.key === "Enter" && !e.shiftKey && (e.target as HTMLElement).tagName === "TEXTAREA") {
      e.preventDefault();
      save();
    }
  });
}
