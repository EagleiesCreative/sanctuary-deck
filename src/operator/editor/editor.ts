import { fit, mountBackground, placeFrame, VALIGN, applyTheme } from "../../shared/render";
import { uid } from "../../shared/store";
import { type Slide, type Song, type TextBox, type Theme, type BoxFrame, DEFAULT_FRAME, DEFAULT_BG, isTransparent } from "../../shared/types";
import { $, esc } from "../dom";
import { slideCard } from "../show-view";
import { themeFor } from "../state";
import { undoEdit, redoEdit, burst, remember } from "./undo";
import { renderPresets } from "./presets";
import { renderFormat } from "./fonts";
import { refreshEditor } from "./split";

// ---------------------------------------------------------------- editor: Edit (type on the slide) and Reflow (lyrics text)

export type EdMode = "edit" | "reflow";

export const edLyrics = $<HTMLTextAreaElement>("ed-lyrics");
/** The main (lyrics) text element and its box on the canvas; rebuilt with the slide. */
export let edText: HTMLElement = document.createElement("div");
/** Which box the format panel edits: the slide's main text, or an extra box's id. */
export const MAIN = "main";
export let boxRefs: { id: string; el: HTMLElement; text: HTMLElement }[] = [];
export const fontSearch = $<HTMLInputElement>("font-search");

export const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
export const snapshotEditor = (): string => JSON.stringify(ed.draft);
export const curSlide = (): Slide | undefined => ed.draft.slides[ed.cur];
/** State other modules change; a module-level `let` can't be reassigned from outside. */
export const ed = {
  editing: null as Song | null,
  /** Working copy of the presentation; nothing touches the library until Done. */
  draft: { id: "draft", kind: "song", title: "", author: "", slides: [] } as Song,
  cur: 0,
  scope: "slide" as "slide" | "all",
  edView: "edit" as EdMode,
  editorSnapshot: "",
  canvasBgKey: "",
  selBox: MAIN,
  boxKey: "",
  /** Slides picked with Shift- or Cmd/Ctrl-click in the strip, by id (ids survive moves and deletes). */
  picked: new Set<string>(),
};
/**
 * The slides "This Slide" formatting changes: every picked slide when the current one is among
 * them, otherwise just the current slide.
 */
export function scopeSlides(): Slide[] {
  const sl = curSlide();
  if (!sl) return [];
  if (ed.picked.size < 2 || !ed.picked.has(sl.id)) return [sl];
  return ed.draft.slides.filter((s) => ed.picked.has(s.id));
}
export const blankSlide = (label = "Slide 1"): Slide => ({ id: uid(), label, text: "" });
/** Blank lines inside a slide would split it in two when it goes back to lyrics text, so fold them. */
export const cleanText = (t: string): string => t.replace(/\r/g, "").replace(/\n[ \t]*\n+/g, "\n").replace(/\s+$/, "");

export function setPressed(selector: string, pick: (el: HTMLElement) => boolean): void {
  document.querySelectorAll<HTMLElement>(selector).forEach((b) => b.setAttribute("aria-selected", String(pick(b))));
}

export function renderStrip(): void {
  const multi = scopeSlides().length > 1;
  $("ed-strip").innerHTML = ed.draft.slides
    .map(
      (sl, i) =>
        `<div class="strip-item${i === ed.cur ? " sel" : multi && ed.picked.has(sl.id) ? " picked" : ""}" data-act="pick-slide" data-i="${i}" tabindex="0" role="button" aria-label="Slide ${i + 1}: ${esc(sl.label)}">${slideCard(ed.draft, sl, i, {})}</div>`,
    )
    .join("");
}

export const extraBox = (id: string): TextBox | undefined => curSlide()?.boxes?.find((b) => b.id === id);
/** A box's style: the slide's style, plus the box's own settings for an extra box. */
export function boxTheme(id: string): Theme {
  const base = themeFor(ed.draft, curSlide());
  return id === MAIN ? base : { ...base, ...(extraBox(id)?.style ?? {}) };
}
export function boxFrame(id: string): BoxFrame {
  if (id !== MAIN) return extraBox(id)?.frame ?? DEFAULT_FRAME;
  const sl = curSlide();
  return sl?.frame ?? (sl?.footer ? { x: 6, y: 6, w: 88, h: 79 } : DEFAULT_FRAME);
}
export function setBoxFrame(id: string, fr: BoxFrame): void {
  const sl = curSlide();
  if (!sl) return;
  if (id === MAIN) sl.frame = fr;
  else {
    const b = extraBox(id);
    if (b) b.frame = fr;
  }
}
const boxText = (id: string): string => (id === MAIN ? curSlide()?.text : extraBox(id)?.text) ?? "";
function setBoxText(id: string, text: string): void {
  const sl = curSlide();
  if (!sl) return;
  if (id === MAIN) sl.text = text;
  else {
    const b = extraBox(id);
    if (b) b.text = text;
  }
}

export function fitCanvas(): void {
  for (const r of boxRefs) fit(r.el, r.text, boxTheme(r.id).size);
  const ref = boxRefs.find((r) => r.id === ed.selBox);
  const max = boxTheme(ed.selBox).size;
  const actual = ref ? parseFloat(ref.text.style.fontSize) || max : max;
  $("ed-fit").textContent = actual < max - 0.01 ? `Shrunk to ${actual} so this text fits` : "";
}

export function placeCaretAtEnd(el: HTMLElement): void {
  el.focus();
  const range = document.createRange();
  range.selectNodeContents(el);
  range.collapse(false);
  const sel = window.getSelection();
  sel?.removeAllRanges();
  sel?.addRange(range);
}

/** One canvas element per text box on the slide, wired for typing; moving and resizing are handled on the canvas. */
function buildCanvasBoxes(): void {
  const sl = curSlide();
  const host = $("ed-boxes");
  host.replaceChildren();
  boxRefs = [];
  if (!sl) return;
  for (const id of [MAIN, ...(sl.boxes ?? []).map((b) => b.id)]) {
    const el = document.createElement("div");
    el.className = "ed-box";
    el.dataset.box = id;
    const text = document.createElement("div");
    text.className = "ed-text";
    text.contentEditable = "plaintext-only";
    text.spellcheck = false;
    text.setAttribute("role", "textbox");
    text.setAttribute("aria-multiline", "true");
    text.setAttribute("aria-label", id === MAIN ? "Slide text" : "Text box");
    const grip = document.createElement("span");
    grip.className = "ed-grip";
    grip.textContent = "Drag to move";
    el.append(text, grip);
    for (const h of ["nw", "ne", "sw", "se"]) {
      const handle = document.createElement("span");
      handle.className = `ed-handle ${h}`;
      handle.dataset.handle = h;
      el.append(handle);
    }
    text.addEventListener("beforeinput", (e) => {
      if (e.inputType === "historyUndo" || e.inputType === "historyRedo") {
        e.preventDefault();
        if (e.inputType === "historyUndo") undoEdit();
        else redoEdit();
        return;
      }
      burst();
    });
    text.addEventListener("input", () => {
      setBoxText(id, text.innerText.replace(/\n$/, ""));
      fitCanvas();
      renderStrip();
      if (id === MAIN) renderPresets();
    });
    text.addEventListener("focus", () => {
      if (ed.selBox !== id) selectBox(id, false);
    });
    host.append(el);
    boxRefs.push({ id, el, text });
    if (id === MAIN) edText = text;
  }
}

export function selectBox(id: string, focusText = true): void {
  ed.selBox = id;
  for (const r of boxRefs) r.el.classList.toggle("sel", r.id === id);
  renderFormat();
  fitCanvas();
  const ref = boxRefs.find((r) => r.id === id);
  if (focusText && ref) placeCaretAtEnd(ref.text);
}

export function addBox(): void {
  const sl = curSlide();
  if (!sl) return;
  remember();
  const box: TextBox = { id: uid(), text: "Text", frame: { x: 20, y: 40, w: 60, h: 20 }, style: { size: 8 } };
  (sl.boxes ??= []).push(box);
  ed.selBox = box.id;
  refreshEditor();
  const ref = boxRefs.find((r) => r.id === box.id);
  if (ref) {
    ref.text.focus();
    const range = document.createRange();
    range.selectNodeContents(ref.text);
    window.getSelection()?.removeAllRanges();
    window.getSelection()?.addRange(range);
  }
}

export function deleteBox(): void {
  const sl = curSlide();
  if (!sl || ed.selBox === MAIN) return;
  remember();
  sl.boxes = (sl.boxes ?? []).filter((b) => b.id !== ed.selBox);
  if (!sl.boxes.length) delete sl.boxes;
  ed.selBox = MAIN;
  refreshEditor();
}

/** Draws the current slide on the canvas exactly as the output would, with every text box editable. */
export function renderCanvas(): void {
  const sl = curSlide();
  if (!sl) return;
  const bg = sl.bg ?? ed.draft.bg ?? DEFAULT_BG;
  const key = JSON.stringify(bg);
  if (key !== ed.canvasBgKey) {
    ed.canvasBgKey = key;
    mountBackground($("ed-canvas-bg"), bg);
    $("ed-canvas").classList.toggle("checker", isTransparent(bg));
  }
  if (ed.selBox !== MAIN && !extraBox(ed.selBox)) ed.selBox = MAIN;
  const layout = `${sl.id}|${(sl.boxes ?? []).map((b) => b.id).join(",")}`;
  if (layout !== ed.boxKey) {
    ed.boxKey = layout;
    buildCanvasBoxes();
  }
  for (const r of boxRefs) {
    const t = boxTheme(r.id);
    placeFrame(r.el, boxFrame(r.id));
    r.el.style.alignItems = VALIGN[t.valign];
    r.el.classList.toggle("sel", r.id === ed.selBox);
    applyTheme(r.text, t);
    const txt = boxText(r.id);
    if (r.text.innerText.replace(/\n$/, "") !== txt) r.text.textContent = txt;
  }
  $("ed-footer").textContent = sl.footer ?? "";
  fitCanvas();
  $<HTMLInputElement>("ed-group").value = sl.label;
  $("ed-pos").textContent = `Slide ${ed.cur + 1} of ${ed.draft.slides.length}`;
}

export const scopeTheme = (): Theme => (ed.scope === "slide" ? themeFor(ed.draft, curSlide()) : themeFor(ed.draft));
/** The style the format panel shows and changes: the selected extra box's, or the slide/presentation scope. */
export const targetTheme = (): Theme => (ed.selBox === MAIN ? scopeTheme() : boxTheme(ed.selBox));
