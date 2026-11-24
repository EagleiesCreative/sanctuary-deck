// ---------------------------------------------------------------- timers panel: named countdowns

import { fmtTimer } from "../shared/render";
import { countdownRemaining, newCountdown, pauseCountdown, resetCountdown, startCountdown } from "../shared/countdown";
import { hydrateIcons } from "../shared/icons";
import { uid } from "../shared/store";
import type { Countdown } from "../shared/types";
import { $, delegate, esc } from "./dom";
import { push } from "./frame";
import { lib, persist } from "./state";

const find = (id: string | undefined): number => lib.countdowns.findIndex((c) => c.id === id);

function row(c: Countdown): string {
  const minutes = Math.round(c.durationMs / 60_000);
  const value =
    c.mode === "until"
      ? `<input class="cd-time" type="time" value="${esc(c.untilTime)}" data-field="until" aria-label="Count down until" />`
      : `<input class="cd-min" type="number" min="0" max="999" value="${minutes}" data-field="minutes" aria-label="Minutes" />`;
  return `<div class="cd" data-id="${esc(c.id)}">
    <div class="row">
      <input class="cd-name" value="${esc(c.name)}" data-field="name" aria-label="Countdown name" spellcheck="false" />
      <span class="cd-readout" data-readout></span>
      <button class="btn icon cd-play" data-act="play" aria-pressed="${c.running}" title="${c.running ? "Pause" : "Start"}" aria-label="${c.running ? "Pause" : "Start"} ${esc(c.name)}"><span data-icon="${c.running ? "pause" : "play"}" data-size="11"></span></button>
      <button class="btn icon" data-act="reset" title="Reset" aria-label="Reset ${esc(c.name)}"><span data-icon="reset" data-size="12"></span></button>
      <button class="btn icon quiet" data-act="remove" title="Remove" aria-label="Remove ${esc(c.name)}"><span data-icon="x" data-size="10"></span></button>
    </div>
    <div class="row">
      <select data-field="mode" aria-label="Countdown type">
        <option value="duration"${c.mode === "duration" ? " selected" : ""}>Minutes</option>
        <option value="until"${c.mode === "until" ? " selected" : ""}>Until</option>
      </select>
      ${value}
      <button class="btn cd-chip" data-act="stage" aria-pressed="${c.onStage}" title="Show on the stage display">Stage</button>
      <button class="btn cd-chip" data-act="audience" aria-pressed="${c.onAudience}" title="Show in a corner of the audience screen">Audience</button>
    </div>
  </div>`;
}

export function renderCountdowns(): void {
  const list = $("cd-list");
  list.innerHTML = lib.countdowns.map(row).join("") || `<p class="faint">No countdowns.</p>`;
  hydrateIcons(list);
  tickReadouts();
}

function tickReadouts(): void {
  const now = Date.now();
  for (const el of document.querySelectorAll<HTMLElement>("#cd-list .cd")) {
    const c = lib.countdowns[find(el.dataset.id)];
    const out = el.querySelector<HTMLElement>("[data-readout]");
    if (!c || !out) continue;
    const rem = countdownRemaining(c, now);
    out.textContent = fmtTimer(rem);
    out.classList.toggle("over", rem < 0);
  }
}

/** Replaces one countdown, saves, and updates the outputs. */
function update(i: number, c: Countdown, rerender = true): void {
  lib.countdowns[i] = c;
  persist();
  push();
  if (rerender) renderCountdowns();
}

/** Wires this module's controls. Called once from main.ts. */
export function initCountdowns(): void {
  const list = $("cd-list");
  delegate(list, "click", (act, el) => {
    const i = find(el.closest<HTMLElement>(".cd")?.dataset.id);
    const c = lib.countdowns[i];
    if (!c) return;
    const now = Date.now();
    if (act === "play") update(i, c.running ? pauseCountdown(c, now) : startCountdown(c, now));
    else if (act === "reset") update(i, resetCountdown(c, now));
    else if (act === "stage") update(i, { ...c, onStage: !c.onStage });
    else if (act === "audience") update(i, { ...c, onAudience: !c.onAudience });
    else if (act === "remove") {
      lib.countdowns.splice(i, 1);
      persist();
      push();
      renderCountdowns();
    }
  });
  list.addEventListener("change", (e) => {
    const field = (e.target as HTMLElement).dataset.field;
    const input = e.target as HTMLInputElement | HTMLSelectElement;
    const i = find(input.closest<HTMLElement>(".cd")?.dataset.id);
    const c = lib.countdowns[i];
    if (!c || !field) return;
    const now = Date.now();
    if (field === "name") update(i, { ...c, name: input.value.trim() || "Countdown" }, false);
    else if (field === "mode") update(i, resetCountdown({ ...c, mode: input.value === "until" ? "until" : "duration" }, now));
    else if (field === "minutes") {
      const next = { ...c, durationMs: Math.max(0, Number(input.value) || 0) * 60_000 };
      update(i, c.running ? next : resetCountdown(next, now));
    } else if (field === "until" && /^\d{2}:\d{2}$/.test(input.value)) {
      const next = { ...c, untilTime: input.value };
      update(i, c.running ? startCountdown({ ...next, running: false }, now) : resetCountdown(next, now));
    }
  });
  // Enter in the name field saves it.
  list.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && (e.target as HTMLElement).dataset.field === "name") (e.target as HTMLInputElement).blur();
  });
  $("cd-add").addEventListener("click", () => {
    lib.countdowns.push(newCountdown(uid(), `Countdown ${lib.countdowns.length + 1}`));
    persist();
    renderCountdowns();
    list.querySelector<HTMLInputElement>(".cd:last-child .cd-name")?.select();
  });
  window.setInterval(tickReadouts, 250);
}
