import { VALIGN } from "../../shared/render";
import { uid } from "../../shared/store";
import { type TextPreset, type Theme, DEFAULT_BG } from "../../shared/types";
import { ask } from "@tauri-apps/plugin-dialog";
import { lib, persist } from "../state";
import { ed, curSlide, MAIN, scopeTheme, extraBox, scopeSlides, targetTheme } from "./editor";
import { $, esc, SVG, toast } from "../dom";
import { thumbStyle, textStyle } from "../show-view";
import { remember } from "./undo";
import { refreshEditor, applyStyle } from "./split";
import { push } from "../frame";

// ---- presets

const presetById = (id: string | undefined): TextPreset | undefined => (id ? lib.presets.find((p) => p.id === id) : undefined);
/** The preset in effect at the chosen scope: a slide follows its own preset, else the presentation's. */
const scopePresetId = (): string | undefined => (ed.scope === "slide" ? (curSlide()?.presetId ?? ed.draft.presetId) : ed.draft.presetId);
const sameStyle = (a: Theme, b: Theme): boolean => (Object.keys(b) as (keyof Theme)[]).every((k) => a[k] === b[k]);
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
  const modified = !!active && !sameStyle(scopeTheme(), active.style);
  $("pr-state").textContent = !isMain ? "Click a preset to style this box" : active ? `${active.name}${modified ? " · modified" : ""}` : "Custom style";
  $("pr-update").hidden = !active || !modified;
  const bg = sl?.bg ?? ed.draft.bg ?? DEFAULT_BG;
  const sample = (sl?.text.trim() || "Sample text").split("\n").slice(0, 2).join("\n");
  $("pr-grid").innerHTML = lib.presets
    .map((p) => {
      const name =
        pst.renamingPreset === p.id
          ? `<input class="pr-rename" value="${esc(p.name)}" aria-label="Preset name" />`
          : `<span class="pr-name">${esc(p.name)}</span>`;
      return `<div class="pr-tile${p.id === activeId ? " on" : ""}" role="listitem">
        <div class="pr-sample" data-act="pr-apply" data-id="${esc(p.id)}" tabindex="0" role="button" aria-label="Apply ${esc(p.name)}" style="${thumbStyle(bg)};align-items:${VALIGN[p.style.valign]}"><span style="${textStyle(p.style)}">${esc(sample)}</span></div>
        ${name}
        <div class="pr-tools">
          <span data-act="pr-rename" data-id="${esc(p.id)}" role="button" tabindex="0" title="Rename" aria-label="Rename ${esc(p.name)}">${SVG.pencil}</span>
          <span data-act="pr-delete" data-id="${esc(p.id)}" role="button" tabindex="0" title="Delete" aria-label="Delete ${esc(p.name)}">${SVG.x}</span>
        </div>
      </div>`;
    })
    .join("");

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
  if (ed.scope === "slide" && sl) {
    for (const s of scopeSlides()) {
      s.presetId = id;
      delete s.style;
    }
  } else {
    ed.draft.presetId = id;
    ed.draft.style = {};
    for (const s of ed.draft.slides) {
      delete s.presetId;
      delete s.style;
    }
  }
  refreshEditor();
}

export function saveNewPreset(name: string): void {
  const p: TextPreset = { id: uid(), name, style: { ...targetTheme() } };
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
