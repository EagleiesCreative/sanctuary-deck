// ---------------------------------------------------------------- props: logo/bug overlays

import { convertFileSrc } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { hydrateIcons } from "../shared/icons";
import { uid } from "../shared/store";
import type { Overlay, OverlayPosition } from "../shared/types";
import { $, delegate, esc, fileTitle, IMAGE_EXT } from "./dom";
import { push } from "./frame";
import { addMediaPaths } from "./media";
import { lib, persist, ui } from "./state";

const POSITIONS: [OverlayPosition, string][] = [
  ["tl", "Top left"],
  ["tr", "Top right"],
  ["bl", "Bottom left"],
  ["br", "Bottom right"],
  ["center", "Centre"],
  ["full", "Full screen"],
];

function row(o: Overlay): string {
  const on = ui.overlaysOn.includes(o.id);
  return `<div class="ov" data-id="${esc(o.id)}">
    <div class="row">
      <span class="ov-pic" style="background-image:url(&quot;${esc(convertFileSrc(o.path))}&quot;)"></span>
      <input class="cd-name" value="${esc(o.name)}" data-field="name" aria-label="Overlay name" spellcheck="false" />
      <button class="btn cd-chip" data-act="toggle" aria-pressed="${on}">${on ? "Hide" : "Show"}</button>
      <button class="btn icon quiet" data-act="remove" title="Remove" aria-label="Remove ${esc(o.name)}"><span data-icon="x" data-size="10"></span></button>
    </div>
    <div class="row">
      <select data-field="position" aria-label="Position">${POSITIONS.map(([v, label]) => `<option value="${v}"${v === o.position ? " selected" : ""}>${label}</option>`).join("")}</select>
      <label class="inline faint" title="Width as % of the screen">Size <input class="cd-min" type="number" min="2" max="100" value="${o.size}" data-field="size"${o.position === "full" ? " disabled" : ""} />%</label>
      <label class="inline faint">Opacity <input class="cd-min" type="number" min="0" max="100" value="${Math.round(o.opacity * 100)}" data-field="opacity" />%</label>
    </div>
  </div>`;
}

export function renderOverlays(): void {
  const list = $("ov-list");
  list.innerHTML = lib.overlays.map(row).join("") || `<p class="faint au-empty">A logo or social handle you can put on screen over any slide.</p>`;
  hydrateIcons(list);
}

/** Shows or hides an overlay on the outputs. */
export function setOverlay(id: string, on: boolean): void {
  if (!lib.overlays.some((o) => o.id === id)) return;
  ui.overlaysOn = on ? [...new Set([...ui.overlaysOn, id])] : ui.overlaysOn.filter((x) => x !== id);
  push();
  renderOverlays();
}

export function hideAllOverlays(): void {
  if (!ui.overlaysOn.length) return;
  ui.overlaysOn = [];
  renderOverlays();
}

function update(id: string, change: Partial<Overlay>): void {
  const o = lib.overlays.find((x) => x.id === id);
  if (!o) return;
  Object.assign(o, change);
  persist();
  push();
}

/** Wires this module's controls. Called once from main.ts. */
export function initOverlays(): void {
  const list = $("ov-list");
  delegate(list, "click", (act, el) => {
    const id = el.closest<HTMLElement>(".ov")?.dataset.id;
    if (!id) return;
    if (act === "toggle") setOverlay(id, !ui.overlaysOn.includes(id));
    else if (act === "remove") {
      lib.overlays = lib.overlays.filter((o) => o.id !== id);
      ui.overlaysOn = ui.overlaysOn.filter((x) => x !== id);
      persist();
      push();
      renderOverlays();
    }
  });
  list.addEventListener("change", (e) => {
    const input = e.target as HTMLInputElement | HTMLSelectElement;
    const id = input.closest<HTMLElement>(".ov")?.dataset.id;
    const field = input.dataset.field;
    if (!id || !field) return;
    const n = Number(input.value);
    if (field === "name") update(id, { name: input.value.trim() || "Overlay" });
    else if (field === "position") {
      update(id, { position: input.value as OverlayPosition });
      renderOverlays();
    } else if (field === "size") update(id, { size: Math.min(100, Math.max(2, n || 12)) });
    else if (field === "opacity") update(id, { opacity: Math.min(100, Math.max(0, Number.isFinite(n) ? n : 100)) / 100 });
  });
  $("ov-add").addEventListener("click", async () => {
    const picked = await open({ multiple: false, filters: [{ name: "Images", extensions: IMAGE_EXT }] });
    if (typeof picked !== "string") return;
    addMediaPaths([picked]);
    lib.overlays.push({ id: uid(), name: fileTitle(picked), path: picked, position: "tr", size: 12, opacity: 1 });
    persist();
    renderOverlays();
  });
}
