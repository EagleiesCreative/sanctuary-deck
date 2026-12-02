import { fit, mountBackground, placeFrame, VALIGN, applyTheme } from "../../shared/render";
import { uid } from "../../shared/store";
import { type Slide, type Song, type TextBox, type Theme, type BoxFrame, type ObjectKind, type ObjectLook, DEFAULT_FRAME, DEFAULT_BG, isTransparent } from "../../shared/types";
import { applyLook, kindOf } from "../../shared/objects";
import { convertFileSrc } from "@tauri-apps/api/core";
import { localPath } from "../state";
import { $, esc, tagColor } from "../dom";
import { slideCard } from "../show-view";
import { themeFor, frameFor, shownVariables } from "../state";
import { varKey, varValue } from "../../shared/variables";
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
/** One per object on the canvas: its placed box, the layer that carries its look, and its words (text boxes only). */
export let boxRefs: { id: string; el: HTMLElement; obj: HTMLElement; text: HTMLElement | null; kind: ObjectKind }[] = [];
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
  /** Resizing keeps the object's shape (the lock in the Shape panel). */
  lockAspect: false,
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
  // A header over each run of slides in one group (Verse 1, Chorus…), in the group's colour.
  $("ed-strip").innerHTML = ed.draft.slides
    .map((sl, i) => {
      const head =
        i === 0 || ed.draft.slides[i - 1].label !== sl.label
          ? `<div class="strip-group" style="--tag:${tagColor(sl.label, ed.draft.kind)}">${esc(sl.label)}</div>`
          : "";
      return `${head}<div class="strip-item${i === ed.cur ? " sel" : multi && ed.picked.has(sl.id) ? " picked" : ""}" data-act="pick-slide" data-i="${i}" tabindex="0" role="button" aria-label="Slide ${i + 1}: ${esc(sl.label)}">${slideCard(ed.draft, sl, i, {})}</div>`;
    })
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
  return frameFor(ed.draft, sl) ?? (sl?.footer ? { x: 6, y: 6, w: 88, h: 79 } : DEFAULT_FRAME);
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
/** The playlist's value for a variable box, which the box shows instead of its own words. */
export const boxVarValue = (id: string): string | undefined => {
  const v = id === MAIN ? undefined : extraBox(id)?.variable;
  return v ? varValue(shownVariables(), v) : undefined;
};
const boxText = (id: string): string => (id === MAIN ? curSlide()?.text : (boxVarValue(id) ?? extraBox(id)?.text)) ?? "";
function setBoxText(id: string, text: string): void {
  const sl = curSlide();
  if (!sl) return;
  if (id === MAIN) sl.text = text;
  else {
    const b = extraBox(id);
    if (!b) return;
    b.text = text;
    // A variable's words are shared: every box for it in this presentation says the same.
    if (b.variable?.trim()) {
      const key = varKey(b.variable);
      for (const s of ed.draft.slides) for (const o of s.boxes ?? []) if (o.variable && varKey(o.variable) === key) o.text = text;
    }
  }
}

export function fitCanvas(): void {
  for (const r of boxRefs) if (r.text) fit(r.el, r.text, boxTheme(r.id).size);
  const ref = boxRefs.find((r) => r.id === ed.selBox);
  const max = boxTheme(ed.selBox).size;
  const actual = ref?.text ? parseFloat(ref.text.style.fontSize) || max : max;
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

// ---- objects: order, kind and look

/** Every object on the slide, bottom to top: the objects under the main text, the main text, the rest. */
export function layerIds(sl: Slide | undefined = curSlide()): string[] {
  if (!sl) return [];
  const ids = (sl.boxes ?? []).map((b) => b.id);
  const below = Math.min(ids.length, Math.max(0, sl.textBelow ?? 0));
  return [...ids.slice(0, below), MAIN, ...ids.slice(below)];
}

/** Puts the slide's objects in the order given (bottom to top; it includes MAIN). */
export function setLayerOrder(order: string[]): void {
  const sl = curSlide();
  if (!sl) return;
  const byId = new Map((sl.boxes ?? []).map((b) => [b.id, b]));
  const boxes = order.filter((id) => id !== MAIN).map((id) => byId.get(id)!).filter(Boolean);
  const below = order.indexOf(MAIN);
  sl.boxes = boxes.length ? boxes : undefined;
  if (below > 0) sl.textBelow = below;
  else delete sl.textBelow;
}

export const objKind = (id: string): ObjectKind => (id === MAIN ? "text" : kindOf(extraBox(id) ?? {}));
export function objLook(id: string): ObjectLook {
  if (id === MAIN) return curSlide()?.textLook ?? {};
  return extraBox(id) ?? {};
}
/** Changes the look of an object; a value of undefined removes that setting. */
export function setObjLook(id: string, patch: Partial<ObjectLook>): void {
  const sl = curSlide();
  if (!sl) return;
  const target: ObjectLook | undefined = id === MAIN ? (sl.textLook ??= {}) : extraBox(id);
  if (!target) return;
  for (const [k, v] of Object.entries(patch) as [keyof ObjectLook, unknown][]) {
    if (v === undefined || v === false) delete target[k];
    else (target as Record<string, unknown>)[k] = v;
  }
  if (id === MAIN && sl.textLook && !Object.keys(sl.textLook).length) delete sl.textLook;
}

/** One canvas element per object, bottom to top; text boxes are wired for typing. Moving and resizing are handled on the canvas. */
function buildCanvasBoxes(): void {
  const sl = curSlide();
  const host = $("ed-boxes");
  host.replaceChildren();
  boxRefs = [];
  if (!sl) return;
  for (const id of layerIds(sl)) {
    const kind = objKind(id);
    const el = document.createElement("div");
    el.className = `ed-box ed-k-${kind}`;
    el.dataset.box = id;
    // The look (rotation, fill…) goes on its own layer so the selection frame and handles stay upright.
    const obj = document.createElement("div");
    obj.className = "ed-obj";
    el.append(obj);
    let text: HTMLElement | null = null;
    if (kind === "text") {
      text = document.createElement("div");
      const t = text;
      t.className = "ed-text";
      t.contentEditable = "plaintext-only";
      t.spellcheck = false;
      t.setAttribute("role", "textbox");
      t.setAttribute("aria-multiline", "true");
      t.setAttribute("aria-label", id === MAIN ? "Slide text" : "Text box");
      obj.append(t);
      t.addEventListener("beforeinput", (e) => {
        if (e.inputType === "historyUndo" || e.inputType === "historyRedo") {
          e.preventDefault();
          if (e.inputType === "historyUndo") undoEdit();
          else redoEdit();
          return;
        }
        burst();
      });
      t.addEventListener("input", () => {
        setBoxText(id, t.innerText.replace(/\n$/, ""));
        fitCanvas();
        renderStrip();
        if (id === MAIN) renderPresets();
      });
      t.addEventListener("focus", () => {
        if (ed.selBox !== id) selectBox(id, false);
      });
    } else if (kind === "image") {
      const img = document.createElement("img");
      img.alt = "";
      img.draggable = false;
      obj.append(img);
    }
    const grip = document.createElement("span");
    grip.className = "ed-grip";
    grip.textContent = "Drag to move";
    el.append(grip);
    for (const h of ["nw", "n", "ne", "e", "se", "s", "sw", "w"]) {
      const handle = document.createElement("span");
      handle.className = `ed-handle ${h}`;
      handle.dataset.handle = h;
      el.append(handle);
    }
    host.append(el);
    boxRefs.push({ id, el, obj, text, kind });
    if (id === MAIN && text) edText = text;
  }
}

export function selectBox(id: string, focusText = true): void {
  ed.selBox = id;
  for (const r of boxRefs) r.el.classList.toggle("sel", r.id === id);
  renderFormat();
  fitCanvas();
  objectsChanged();
  const ref = boxRefs.find((r) => r.id === id);
  if (focusText && ref?.text) placeCaretAtEnd(ref.text);
}

/** Set by objects.ts: redraws the Objects list and the Shape panel when the selection or an object changes. */
export let objectsChanged: () => void = () => undefined;
export function onObjectsChanged(fn: () => void): void {
  objectsChanged = fn;
}

/** Adds an object on top of the slide and selects it. */
export function addObject(box: TextBox): void {
  const sl = curSlide();
  if (!sl) return;
  remember();
  (sl.boxes ??= []).push(box);
  ed.selBox = box.id;
  refreshEditor();
}

export function addBox(): void {
  addObject({ id: uid(), kind: "text", text: "Text", frame: { x: 20, y: 40, w: 60, h: 20 }, style: { size: 8 } });
  const ref = boxRefs.find((r) => r.id === ed.selBox);
  if (ref?.text) {
    ref.text.focus();
    const range = document.createRange();
    range.selectNodeContents(ref.text);
    window.getSelection()?.removeAllRanges();
    window.getSelection()?.addRange(range);
  }
}

/** Adds a rectangle or ellipse, white and centred. */
export function addShape(kind: "rect" | "ellipse"): void {
  addObject({ id: uid(), kind, text: "", frame: kind === "ellipse" ? { x: 40, y: 32, w: 20, h: 35.6 } : { x: 30, y: 30, w: 40, h: 40 }, fill: "#ffffff" });
}

/** Adds a picture in its own shape, as large as fits in the middle half of the slide. */
export function addPicture(path: string, iw: number, ih: number): void {
  const ratio = iw > 0 && ih > 0 ? iw / ih : 16 / 9;
  // In % of the slide: width % = height % × ratio × 9/16.
  let w = 50;
  let h = (w * 16) / 9 / ratio;
  if (h > 60) {
    h = 60;
    w = (h * ratio * 9) / 16;
  }
  addObject({ id: uid(), kind: "image", text: "", path, frame: { x: (100 - w) / 2, y: (100 - h) / 2, w, h } });
}

/** A copy of the selected object, a little down and to the right. */
export function duplicateObject(): void {
  const sl = curSlide();
  const b = extraBox(ed.selBox);
  if (!sl || !b) return;
  remember();
  const copy: TextBox = { ...clone(b), id: uid(), name: undefined, frame: { ...b.frame, x: Math.min(100 - b.frame.w, b.frame.x + 2), y: Math.min(100 - b.frame.h, b.frame.y + 2) } };
  const order = layerIds(sl);
  order.splice(order.indexOf(b.id) + 1, 0, copy.id);
  (sl.boxes ??= []).push(copy);
  setLayerOrder(order);
  ed.selBox = copy.id;
  refreshEditor();
}

export function deleteBox(): void {
  const sl = curSlide();
  if (!sl || ed.selBox === MAIN) return;
  remember();
  const order = layerIds(sl).filter((id) => id !== ed.selBox);
  sl.boxes = (sl.boxes ?? []).filter((b) => b.id !== ed.selBox);
  setLayerOrder(order);
  ed.selBox = MAIN;
  refreshEditor();
}

/** Moves the selected object in the stacking order: "front", "back", or one step "fwd" / "bwd". */
export function arrange(dir: "front" | "back" | "fwd" | "bwd"): void {
  const order = layerIds();
  const i = order.indexOf(ed.selBox);
  if (i < 0) return;
  const to = dir === "front" ? order.length - 1 : dir === "back" ? 0 : dir === "fwd" ? Math.min(order.length - 1, i + 1) : Math.max(0, i - 1);
  if (to === i) return;
  remember();
  order.splice(i, 1);
  order.splice(to, 0, ed.selBox);
  setLayerOrder(order);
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
  const layout = `${sl.id}|${layerIds(sl).map((id) => `${id}:${objKind(id)}`).join(",")}`;
  if (layout !== ed.boxKey) {
    ed.boxKey = layout;
    buildCanvasBoxes();
  }
  for (const r of boxRefs) {
    placeFrame(r.el, boxFrame(r.id));
    r.el.classList.toggle("sel", r.id === ed.selBox);
    const look = objLook(r.id);
    applyLook(r.obj, look, r.kind);
    // Hidden objects stay faintly visible here so they can still be found and picked.
    r.el.classList.toggle("is-hidden", !!look.hidden);
    if (r.kind === "image") {
      const path = extraBox(r.id)?.path;
      const img = r.obj.querySelector("img");
      const url = path ? convertFileSrc(localPath(path)) : "";
      if (img && img.getAttribute("src") !== url) img.src = url;
    }
    if (!r.text) continue;
    // A variable with a value in the playlist shows that value; it's changed in Playlist ▸ Variables.
    const isVar = !!extraBox(r.id)?.variable?.trim();
    const locked = boxVarValue(r.id) !== undefined;
    r.el.classList.toggle("is-var", isVar);
    const editable = locked ? "false" : "plaintext-only";
    if (r.text.contentEditable !== editable) r.text.contentEditable = editable;
    r.el.title = locked ? `{${extraBox(r.id)!.variable!.trim()}}: set in Playlist ▸ Variables…` : "";
    const t = boxTheme(r.id);
    r.obj.style.alignItems = VALIGN[t.valign];
    applyTheme(r.text, t);
    const txt = boxText(r.id);
    if (r.text.innerText.replace(/\n$/, "") !== txt) r.text.textContent = txt;
  }
  $("ed-footer").textContent = sl.footer ?? "";
  fitCanvas();
  $<HTMLInputElement>("ed-group").value = sl.label;
  $("ed-pos").textContent = `Slide ${ed.cur + 1} of ${ed.draft.slides.length}`;
  objectsChanged();
}

export const scopeTheme = (): Theme => (ed.scope === "slide" ? themeFor(ed.draft, curSlide()) : themeFor(ed.draft));
/** The style the format panel shows and changes: the selected extra box's, or the slide/presentation scope. */
export const targetTheme = (): Theme => (ed.selBox === MAIN ? scopeTheme() : boxTheme(ed.selBox));
