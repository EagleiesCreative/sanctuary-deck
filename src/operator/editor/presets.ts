import { applyTheme, fit, placeFrame, VALIGN } from "../../shared/render";
import { uid } from "../../shared/store";
import { setVariableBoxes, variableBoxes, variableLayoutKey } from "../../shared/variables";
import { type BoxFrame, type Song, type TextPreset, type Theme, DEFAULT_BG } from "../../shared/types";
import { ask } from "@tauri-apps/plugin-dialog";
import { frameFor, lib, persist } from "../state";
import { ed, curSlide, MAIN, scopeTheme, extraBox, scopeSlides, targetTheme } from "./editor";
import { $, esc, SVG, toast } from "../dom";
import { thumbStyle } from "../show-view";
import { remember } from "./undo";
import { refreshEditor, applyStyle } from "./split";
import { push } from "../frame";

// ---- presets

const presetById = (id: string | undefined): TextPreset | undefined => (id ? lib.presets.find((p) => p.id === id) : undefined);
/** The preset in effect at the chosen scope: a slide follows its own preset, else the presentation's. */
const scopePresetId = (): string | undefined => (ed.scope === "slide" ? (curSlide()?.presetId ?? ed.draft.presetId) : ed.draft.presetId);
const sameStyle = (a: Theme, b: Theme): boolean => (Object.keys(b) as (keyof Theme)[]).every((k) => a[k] === b[k]);
const near = (a: number, b: number): boolean => Math.abs(a - b) < 0.05;
const sameFrame = (a: BoxFrame | undefined, b: BoxFrame | undefined): boolean =>
  !a || !b ? !a && !b : near(a.x, b.x) && near(a.y, b.y) && near(a.w, b.w) && near(a.h, b.h);
const copyFrame = (f: BoxFrame | undefined): BoxFrame | undefined => (f ? { x: f.x, y: f.y, w: f.w, h: f.h } : undefined);

/** Gives a slide the preset's text position (or the standard one), and its variable boxes when it has some. */
function placeLikePreset(s: Song["slides"][number], p: TextPreset): void {
  const f = copyFrame(p.frame);
  if (f) s.frame = f;
  else delete s.frame;
  if (p.boxes?.length && variableLayoutKey(variableBoxes(s)) !== variableLayoutKey(p.boxes)) setVariableBoxes(s, p.boxes);
}
/** A slide's variable boxes as a preset keeps them. */
const presetBoxes = (s: Song["slides"][number] | undefined): TextPreset["boxes"] => {
  const boxes = s ? variableBoxes(s) : [];
  return boxes.length ? (JSON.parse(JSON.stringify(boxes)) as NonNullable<TextPreset["boxes"]>) : undefined;
};
const sameBoxes = (s: Song["slides"][number] | undefined, p: TextPreset): boolean =>
  variableLayoutKey(s ? variableBoxes(s) : []) === variableLayoutKey(p.boxes ?? []);
/** State other modules change; a module-level `let` can't be reassigned from outside. */
export const pst = {
  renamingPreset: "",
};

/** Preset tiles: each shows this slide's own text and background in that preset's style. */
export function renderPresets(): void {
  const sl = curSlide();
  const isMain = ed.selBox === MAIN;
  const activeId = isMain ? scopePresetId() : undefined;
  const active = presetById(activeId);
  const modified = !!active && (!sameStyle(scopeTheme(), active.style) || !sameFrame(frameFor(ed.draft, sl), active.frame) || !sameBoxes(sl, active));
  $("pr-state").textContent = !isMain ? "Click a preset to style this box" : active ? `${active.name}${modified ? " · modified" : ""}` : "Custom style";
  $("pr-update").hidden = !active || !modified;
  const bg = sl?.bg ?? ed.draft.bg ?? DEFAULT_BG;
  // The slide's own words, drawn exactly as a screen would: same size, weight, box and fitting.
  const sample = sl?.text.trim() || "Sample text";
  $("pr-grid").innerHTML = lib.presets
    .map((p) => {
      const name =
        pst.renamingPreset === p.id
          ? `<input class="pr-rename" value="${esc(p.name)}" aria-label="Preset name" />`
          : `<span class="pr-name">${esc(p.name)}</span>`;
      return `<div class="pr-tile${p.id === activeId ? " on" : ""}" role="listitem">
        <div class="pr-sample" data-act="pr-apply" data-id="${esc(p.id)}" tabindex="0" role="button" aria-label="Apply ${esc(p.name)}" style="${thumbStyle(bg)}"><div class="pr-box" data-pr="${esc(p.id)}"><div class="pr-inner">${esc(sample)}</div></div></div>
        ${name}
        <div class="pr-tools">
          <span data-act="pr-rename" data-id="${esc(p.id)}" role="button" tabindex="0" title="Rename" aria-label="Rename ${esc(p.name)}">${SVG.pencil}</span>
          <span data-act="pr-delete" data-id="${esc(p.id)}" role="button" tabindex="0" title="Delete" aria-label="Delete ${esc(p.name)}">${SVG.x}</span>
        </div>
      </div>`;
    })
    .join("");

  drawPresetSamples();
  const input = $("pr-grid").querySelector<HTMLInputElement>(".pr-rename");
  if (!input) return;
  input.focus();
  input.select();
  let done = false;
  const finish = (commit: boolean): void => {
    if (done) return;
    done = true;
    const p = presetById(pst.renamingPreset);
    pst.renamingPreset = "";
    if (p && commit && input.value.trim()) {
      p.name = input.value.trim();
      persist();
    }
    renderPresets();
  };
  input.addEventListener("keydown", (e) => {
    e.stopPropagation();
    if (e.key === "Enter") {
      e.preventDefault();
      finish(true);
    } else if (e.key === "Escape") finish(false);
  });
  input.addEventListener("blur", () => finish(true));
}

/** Styles, places and fits each tile's text the way render.ts does on a screen. */
function drawPresetSamples(): void {
  $("pr-grid")
    .querySelectorAll<HTMLElement>(".pr-box[data-pr]")
    .forEach((box) => {
      const p = presetById(box.dataset.pr);
      const inner = box.firstElementChild as HTMLElement | null;
      if (!p || !inner) return;
      applyTheme(inner, p.style);
      box.style.alignItems = VALIGN[p.style.valign ?? "middle"];
      placeFrame(box, p.frame);
      fit(box, inner, p.style.size);
    });
}

// Tiles drawn while the panel was hidden have no size to fit into; fit them once it shows.
let fitWatch: ResizeObserver | null = null;
export function watchPresetGrid(): void {
  if (fitWatch || typeof ResizeObserver === "undefined") return;
  let lastW = 0;
  fitWatch = new ResizeObserver((entries) => {
    const w = Math.round(entries[0]?.contentRect.width ?? 0);
    if (w && w !== lastW) {
      lastW = w;
      drawPresetSamples();
    }
  });
  fitWatch.observe($("pr-grid"));
}

/** Links the slide (or the whole presentation) to a preset, dropping overrides so it looks exactly like it. */
export function applyPreset(id: string): void {
  remember();
  if (ed.selBox !== MAIN) {
    // Extra boxes take a copy of the preset's look.
    const b = extraBox(ed.selBox);
    const p = presetById(id);
    if (b && p) b.style = { ...p.style };
    refreshEditor();
    return;
  }
  const sl = curSlide();
  const p = presetById(id);
  if (ed.scope === "slide" && sl) {
    for (const s of scopeSlides()) {
      s.presetId = id;
      delete s.style;
      if (p) placeLikePreset(s, p);
    }
  } else {
    ed.draft.presetId = id;
    ed.draft.style = {};
    for (const s of ed.draft.slides) {
      delete s.presetId;
      delete s.style;
      if (p) placeLikePreset(s, p);
    }
  }
  refreshEditor();
}

export function saveNewPreset(name: string): void {
  const frame = ed.selBox === MAIN ? copyFrame(curSlide()?.frame) : undefined;
  // The slide's variable boxes (worship leader, copyright…) come along, so importing with this preset adds them.
  const boxes = ed.selBox === MAIN ? presetBoxes(curSlide()) : undefined;
  const p: TextPreset = { id: uid(), name, style: { ...targetTheme() }, ...(frame ? { frame } : {}), ...(boxes ? { boxes } : {}) };
  lib.presets.push(p);
  persist();
  applyPreset(p.id);
  toast(`Saved preset “${name}”`);
}

/** Makes the active preset match the current look; every slide that uses it changes too. */
export function updateActivePreset(): void {
  const p = presetById(scopePresetId());
  if (!p) return;
  remember();
  p.style = { ...scopeTheme() };
  const sl = curSlide();
  // The text position too, and on every slide that follows this preset.
  const frame = copyFrame(sl?.frame);
  if (frame) p.frame = frame;
  else delete p.frame;
  const boxes = presetBoxes(sl);
  if (boxes) p.boxes = boxes;
  else delete p.boxes;
  for (const song of [...lib.songs, ed.draft])
    for (const s of song.slides) if ((s.presetId ?? song.presetId) === p.id && s !== sl) placeLikePreset(s, p);
  if (ed.scope === "slide" && sl) for (const s of scopeSlides()) delete s.style;
  else ed.draft.style = {};
  persist();
  refreshEditor();
  push();
  toast(`Updated “${p.name}” everywhere it's used`);
}

export async function deletePreset(id: string): Promise<void> {
  const p = presetById(id);
  if (!p) return;
  if (!(await ask(`Delete the preset “${p.name}”? Slides using it go back to the presentation style.`, { title: "Delete preset", kind: "warning" }))) return;
  remember();
  lib.presets = lib.presets.filter((x) => x.id !== id);
  const unlink = (o: { presetId?: string }): void => {
    if (o.presetId === id) delete o.presetId;
  };
  for (const song of [...lib.songs, ed.draft]) {
    unlink(song);
    song.slides.forEach(unlink);
  }
  persist();
  refreshEditor();
  push();
}

export function toggleStyle(key: "bold" | "italic" | "upper"): void {
  remember();
  applyStyle({ [key]: !targetTheme()[key] });
}
