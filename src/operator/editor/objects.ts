// ---------------------------------------------------------------- editor: objects, Shape panel, rulers

// The slide editor's object tools: the Objects list (top first), the Shape tab (position and size in
// screen pixels, flips, rotation, opacity, fill, stroke, corners, shadow, hidden, stacking), adding
// shapes and pictures, the Shape / Text / Slide tabs, the rulers, the X·Y·W·H readout, zoom, and the
// checkerboard and grid switches under the canvas.
import { convertFileSrc } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { kindName, objectName } from "../../shared/objects";
import { uid } from "../../shared/store";
import type { BoxFrame, ObjectKind, TextBox } from "../../shared/types";
import { $, esc, IMAGE_EXT, toast } from "../dom";
import { cleanVarName, varKey } from "../../shared/variables";
import { lib } from "../state";
import { intoMediaFolderOne } from "../media-folder";
import { addPicture, addShape, arrange, boxFrame, duplicateObject, ed, extraBox, layerIds, MAIN, objKind, objLook, onObjectsChanged, selectBox, setBoxFrame, setObjLook } from "./editor";
import { refreshEditor } from "./split";
import { burst, remember } from "./undo";

/** The outputs' picture, in pixels: the Shape panel and rulers speak in these. */
const W = 1920;
const H = 1080;
const pxX = (pct: number): number => Math.round((pct / 100) * W);
const pxY = (pct: number): number => Math.round((pct / 100) * H);
/** Lengths in the slide format are % of the screen height. */
const toPx = (pctH: number): number => Math.round((pctH / 100) * H);
const fromPx = (px: number): number => Math.round((px / H) * 1000) / 10;

const ICON: Record<ObjectKind, string> = {
  text: '<path d="M5 6V4h14v2M9 20h6M12 4v16" />',
  rect: '<rect x="4" y="6" width="16" height="12" rx="1.5" />',
  ellipse: '<ellipse cx="12" cy="12" rx="8.5" ry="6.5" />',
  image: '<rect x="3" y="4" width="18" height="16" rx="2" /><circle cx="9" cy="10" r="2" /><path d="m21 16-5-5-9 9" />',
};
const EYE_OPEN = '<path d="M3 12s3-6 9-6 9 6 9 6-3 6-9 6-9-6-9-6z" /><circle cx="12" cy="12" r="2.5" />';
const EYE_SHUT = '<path d="M3 3l18 18" /><path d="M10.6 6.1A9.8 9.8 0 0 1 12 6c6 0 9 6 9 6a15 15 0 0 1-2.7 3.4M6.6 7.6C4.3 9.2 3 12 3 12s3 6 9 6a9.5 9.5 0 0 0 4.4-1" />';
const svg = (d: string): string =>
  `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;

// ---- Objects list

function nameOf(id: string): string {
  if (id === MAIN) return "Slide text";
  const b = extraBox(id);
  return b ? objectName(b) : "";
}

function renderObjectList(): void {
  $("ed-objs").innerHTML = layerIds()
    .reverse()
    .map((id) => {
      const hidden = !!objLook(id).hidden;
      const sel = id === ed.selBox;
      const name = esc(nameOf(id));
      return `<li class="ed-obj-row${sel ? " sel" : ""}${hidden ? " off" : ""}" role="option" aria-selected="${sel}" data-obj="${esc(id)}" tabindex="${sel ? 0 : -1}">
        <span class="ed-obj-ic">${svg(ICON[objKind(id)])}</span>
        <span class="ed-obj-name">${name}</span>
        <button type="button" class="ed-obj-eye" data-eye="${esc(id)}" aria-pressed="${!hidden}" title="${hidden ? "Show" : "Hide"} this object" aria-label="${hidden ? "Show" : "Hide"} ${name}">${svg(hidden ? EYE_SHUT : EYE_OPEN)}</button>
      </li>`;
    })
    .join("");
}

// ---- variables

/** Variable names in use anywhere (the library and this presentation), for the name suggestions. */
function knownVariables(): string[] {
  const seen = new Map<string, string>();
  for (const song of [ed.draft, ...lib.songs])
    for (const s of song.slides) for (const b of s.boxes ?? []) if (b.variable?.trim() && !seen.has(varKey(b.variable))) seen.set(varKey(b.variable), b.variable.trim());
  for (const svc of lib.services) for (const k of Object.keys(svc.variables ?? {})) if (!seen.has(varKey(k))) seen.set(varKey(k), k);
  return [...seen.values()].sort((a, c) => a.localeCompare(c));
}

/**
 * Puts a copy of a box on every other slide of the presentation, on top. A slide that already has a
 * box for the same variable (or with the same id) gets that box replaced, keeping its stacking place.
 * Returns how many slides gained it.
 */
function copyToAllSlides(b: TextBox): number {
  const key = b.variable?.trim() ? varKey(b.variable) : "";
  let added = 0;
  for (const s of ed.draft.slides) {
    if (s.boxes?.includes(b)) continue;
    const copy: TextBox = { ...(JSON.parse(JSON.stringify(b)) as TextBox), id: uid() };
    const boxes = s.boxes ?? [];
    const at = boxes.findIndex((o) => (key && o.variable && varKey(o.variable) === key) || o.id === b.id);
    if (at >= 0) boxes[at] = copy;
    else {
      boxes.push(copy);
      added++;
    }
    s.boxes = boxes;
  }
  return added;
}

// ---- Shape tab

const inp = (id: string): HTMLInputElement => $<HTMLInputElement>(id);
/** Leaves a box alone while it's being typed in. */
function setVal(id: string, v: string | number): void {
  const el = inp(id);
  if (document.activeElement !== el) el.value = String(v);
}

function renderShapePanel(): void {
  const id = ed.selBox;
  const kind = objKind(id);
  const look = objLook(id);
  const fr = boxFrame(id);
  const isMain = id === MAIN;
  const box = extraBox(id);
  $("box-label").textContent = isMain ? "" : kindName(kind);
  const name = inp("sh-name");
  name.disabled = isMain;
  if (document.activeElement !== name) name.value = isMain ? "Slide text" : (box?.name ?? "");
  name.placeholder = box ? objectName({ ...box, name: undefined }) : "";
  // Only extra text boxes can stand for a variable.
  const canVar = !isMain && kind === "text";
  $("sh-var-row").hidden = !canVar;
  if (canVar) {
    setVal("sh-var", box?.variable ?? "");
    ($("sh-var-all") as HTMLButtonElement).disabled = ed.draft.slides.length < 2;
    const names = knownVariables();
    const pick = $<HTMLSelectElement>("sh-var-pick");
    pick.hidden = !names.length;
    pick.innerHTML = `<option value="" disabled selected>Existing variables</option>${names.map((n) => `<option value="${esc(n)}">${esc(n)}</option>`).join("")}`;
  }
  setVal("sh-x", pxX(fr.x));
  setVal("sh-y", pxY(fr.y));
  setVal("sh-w", pxX(fr.w));
  setVal("sh-h", pxY(fr.h));
  setVal("sh-rot", Math.round(look.rotate ?? 0));
  $("sh-fliph").setAttribute("aria-pressed", String(!!look.flipH));
  $("sh-flipv").setAttribute("aria-pressed", String(!!look.flipV));
  $("sh-lock").setAttribute("aria-pressed", String(ed.lockAspect));
  const op = Math.round((look.opacity ?? 1) * 100);
  setVal("sh-op", op);
  $("sh-op-val").textContent = `${op}%`;
  const shape = kind === "rect" || kind === "ellipse";
  inp("sh-fill-on").checked = shape || !!look.fill;
  inp("sh-fill-on").disabled = shape;
  setVal("sh-fill", look.fill ?? (shape ? "#ffffff" : "#000000"));
  inp("sh-stroke-on").checked = !!look.stroke;
  setVal("sh-stroke", look.stroke?.color ?? "#ffffff");
  setVal("sh-stroke-w", look.stroke ? Math.max(1, toPx(look.stroke.width)) : 4);
  setVal("sh-radius", toPx(look.radius ?? 0));
  inp("sh-radius").disabled = kind === "ellipse";
  inp("sh-shadow").checked = !!look.shadow;
  inp("sh-hidden").checked = !!look.hidden;
  ($("bx-del") as HTMLButtonElement).disabled = isMain;
  ($("ob-dup") as HTMLButtonElement).disabled = isMain;
  $("bx-reset").hidden = !isMain;
  // The Text tab only means something for words.
  const textTab = document.querySelector<HTMLButtonElement>('[data-etab="text"]')!;
  textTab.disabled = kind !== "text";
  if (kind !== "text" && tab === "text") setTab("shape");
  showFrameNumbers(fr);
}

/** The X · Y · W · H readout under the canvas, in screen pixels. */
export function showFrameNumbers(fr: BoxFrame): void {
  $("st-x").textContent = String(pxX(fr.x));
  $("st-y").textContent = String(pxY(fr.y));
  $("st-w").textContent = String(pxX(fr.w));
  $("st-h").textContent = String(pxY(fr.h));
}

function render(): void {
  renderObjectList();
  renderShapePanel();
  layoutBoard();
}

/** Applies a position or size typed in the panel, in pixels. */
function setFrameFromPanel(field: "x" | "y" | "w" | "h", px: number): void {
  if (!Number.isFinite(px)) return;
  const id = ed.selBox;
  const fr = { ...boxFrame(id) };
  const pct = (field === "x" || field === "w" ? px / W : px / H) * 100;
  const ratio = fr.w > 0 ? fr.h / fr.w : 1;
  if (field === "x") fr.x = pct;
  else if (field === "y") fr.y = pct;
  else if (field === "w") {
    fr.w = Math.max(0.5, pct);
    if (ed.lockAspect) fr.h = fr.w * ratio;
  } else {
    fr.h = Math.max(0.5, pct);
    if (ed.lockAspect) fr.w = fr.h / ratio;
  }
  const r2 = (n: number): number => Math.round(n * 100) / 100;
  remember();
  setBoxFrame(id, { x: r2(fr.x), y: r2(fr.y), w: r2(fr.w), h: r2(fr.h) });
  refreshEditor();
}

function alignOnSlide(how: string): void {
  const id = ed.selBox;
  const fr = { ...boxFrame(id) };
  if (how === "left") fr.x = 0;
  else if (how === "hcenter") fr.x = (100 - fr.w) / 2;
  else if (how === "right") fr.x = 100 - fr.w;
  else if (how === "top") fr.y = 0;
  else if (how === "vcenter") fr.y = (100 - fr.h) / 2;
  else if (how === "bottom") fr.y = 100 - fr.h;
  remember();
  setBoxFrame(id, fr);
  refreshEditor();
}

/** A look change from the panel: one undo step per burst of edits, then a redraw. */
function look(patch: Parameters<typeof setObjLook>[1]): void {
  burst();
  setObjLook(ed.selBox, patch);
  refreshEditor();
}

// ---- tabs

let tab: "shape" | "text" | "slide" = "shape";
function setTab(t: typeof tab): void {
  tab = t;
  document.querySelectorAll<HTMLElement>("[data-etab]").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.etab === t)));
  $("ei-shape").hidden = t !== "shape";
  $("ei-text").hidden = t !== "text";
  $("ei-slide").hidden = t !== "slide";
}

// ---- canvas: zoom, rulers

let zoom: "fit" | number = "fit";

/** Sizes the canvas for the zoom and redraws the rulers to match. */
function layoutBoard(): void {
  const canvas = $("ed-canvas");
  if (zoom === "fit") canvas.style.removeProperty("width");
  else canvas.style.width = `${W * zoom}px`;
  $("ed-canvas-wrap").classList.toggle("zoomed", zoom !== "fit");
  drawRulers();
}

/** Labels every 100 output pixels (200 or 500 when they'd crowd), lined up with the canvas. */
function drawRulers(): void {
  const c = $("ed-canvas").getBoundingClientRect();
  const hr = $("ruler-h");
  const vr = $("ruler-v");
  const hb = hr.getBoundingClientRect();
  const vb = vr.getBoundingClientRect();
  if (!c.width || !hb.width || !vb.height) return;
  const scale = c.width / W;
  const step = scale * 100 >= 44 ? 100 : scale * 200 >= 44 ? 200 : 500;
  const marks = (len: number, origin: number): number[] => {
    const out: number[] = [];
    for (let v = Math.ceil(-origin / scale / step) * step; origin + v * scale <= len; v += step) out.push(v);
    return out;
  };
  const ox = c.left - hb.left;
  const oy = c.top - vb.top;
  for (const [r, off] of [
    [hr, ox],
    [vr, oy],
  ] as const) {
    r.style.setProperty("--tick", `${(step / 10) * scale}px`);
    r.style.setProperty("--off", `${off}px`);
  }
  hr.innerHTML = marks(hb.width, ox)
    .map((v) => `<span style="left:${ox + v * scale}px">${v}</span>`)
    .join("");
  vr.innerHTML = marks(vb.height, oy)
    .map((v) => `<span style="top:${oy + v * scale}px">${v}</span>`)
    .join("");
}

// ---- adding

async function pickPicture(): Promise<void> {
  const picked = await open({ multiple: false, filters: [{ name: "Pictures", extensions: IMAGE_EXT }] });
  if (typeof picked !== "string") return;
  const path = await intoMediaFolderOne(picked);
  // Its real shape, so it isn't squashed.
  const size = await new Promise<{ w: number; h: number }>((resolve) => {
    const img = new Image();
    img.onload = () => resolve({ w: img.naturalWidth, h: img.naturalHeight });
    img.onerror = () => resolve({ w: 16, h: 9 });
    img.src = convertFileSrc(path);
  });
  addPicture(path, size.w, size.h);
  setTab("shape");
}

/** Wires the object tools. Called once from wiring.ts. */
export function initObjects(): void {
  onObjectsChanged(render);
  $("ob-rect").addEventListener("click", () => {
    addShape("rect");
    setTab("shape");
  });
  $("ob-ellipse").addEventListener("click", () => {
    addShape("ellipse");
    setTab("shape");
  });
  $("ob-image").addEventListener("click", () => void pickPicture());
  $("ob-dup").addEventListener("click", duplicateObject);
  $("ob-front").addEventListener("click", () => arrange("front"));
  $("ob-fwd").addEventListener("click", () => arrange("fwd"));
  $("ob-bwd").addEventListener("click", () => arrange("bwd"));
  $("ob-back").addEventListener("click", () => arrange("back"));

  // Objects list: click picks; the eye shows or hides; arrow keys move through it.
  const list = $("ed-objs");
  list.addEventListener("click", (e) => {
    const t = e.target as HTMLElement;
    const eye = t.closest<HTMLElement>("[data-eye]");
    if (eye) {
      const id = eye.dataset.eye!;
      remember();
      setObjLook(id, { hidden: !objLook(id).hidden });
      refreshEditor();
      return;
    }
    const row = t.closest<HTMLElement>("[data-obj]");
    if (row) selectBox(row.dataset.obj!, false);
  });
  list.addEventListener("dblclick", (e) => {
    const row = (e.target as HTMLElement).closest<HTMLElement>("[data-obj]");
    if (row && objKind(row.dataset.obj!) === "text") {
      selectBox(row.dataset.obj!, true);
      setTab("text");
    }
  });
  list.addEventListener("keydown", (e) => {
    if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
    e.preventDefault();
    const ids = layerIds().reverse();
    const next = ids[ids.indexOf(ed.selBox) + (e.key === "ArrowDown" ? 1 : -1)];
    if (!next) return;
    selectBox(next, false);
    list.querySelector<HTMLElement>(`[data-obj="${CSS.escape(next)}"]`)?.focus();
  });

  // Shape panel
  inp("sh-name").addEventListener("input", () => {
    const b = extraBox(ed.selBox);
    if (!b) return;
    burst();
    const v = inp("sh-name").value.trim();
    if (v) b.name = v;
    else delete b.name;
    renderObjectList();
  });
  $<HTMLSelectElement>("sh-var-pick").addEventListener("change", (e) => {
    const s = e.target as HTMLSelectElement;
    if (!s.value) return;
    inp("sh-var").value = s.value;
    inp("sh-var").dispatchEvent(new Event("change"));
  });
  inp("sh-var").addEventListener("change", () => {
    const b = extraBox(ed.selBox);
    if (!b) return;
    remember();
    const v = cleanVarName(inp("sh-var").value);
    if (v) {
      b.variable = v;
      // Join the words other boxes for this variable already have.
      const key = varKey(v);
      const other = ed.draft.slides.flatMap((s) => s.boxes ?? []).find((o) => o !== b && o.variable && varKey(o.variable) === key);
      if (other) b.text = other.text;
    } else delete b.variable;
    refreshEditor();
  });
  $("sh-var-all").addEventListener("click", () => {
    const b = extraBox(ed.selBox);
    if (!b) return;
    remember();
    const n = copyToAllSlides(b);
    refreshEditor();
    toast(n ? `Put “${objectName(b)}” on ${n} more ${n === 1 ? "slide" : "slides"}` : "Every slide already has it");
  });
  for (const [id, field] of [
    ["sh-x", "x"],
    ["sh-y", "y"],
    ["sh-w", "w"],
    ["sh-h", "h"],
  ] as const) {
    inp(id).addEventListener("change", () => setFrameFromPanel(field, Number(inp(id).value)));
  }
  document.querySelectorAll<HTMLElement>("[data-oalign]").forEach((b) => b.addEventListener("click", () => alignOnSlide(b.dataset.oalign!)));
  $("sh-lock").addEventListener("click", () => {
    ed.lockAspect = !ed.lockAspect;
    $("sh-lock").setAttribute("aria-pressed", String(ed.lockAspect));
  });
  $("sh-fliph").addEventListener("click", () => look({ flipH: !objLook(ed.selBox).flipH }));
  $("sh-flipv").addEventListener("click", () => look({ flipV: !objLook(ed.selBox).flipV }));
  inp("sh-rot").addEventListener("change", () => {
    const d = Math.round(Number(inp("sh-rot").value)) % 360;
    look({ rotate: Number.isFinite(d) && d !== 0 ? d : undefined });
  });
  inp("sh-op").addEventListener("input", () => {
    const v = Number(inp("sh-op").value) / 100;
    $("sh-op-val").textContent = `${Math.round(v * 100)}%`;
    look({ opacity: v >= 1 ? undefined : v });
  });
  const isShape = (): boolean => objKind(ed.selBox) === "rect" || objKind(ed.selBox) === "ellipse";
  const fillNow = (): void => look({ fill: inp("sh-fill-on").checked || isShape() ? inp("sh-fill").value : undefined });
  inp("sh-fill-on").addEventListener("change", fillNow);
  inp("sh-fill").addEventListener("input", () => {
    inp("sh-fill-on").checked = true;
    fillNow();
  });
  const strokeNow = (): void =>
    look({ stroke: inp("sh-stroke-on").checked ? { color: inp("sh-stroke").value, width: fromPx(Math.max(1, Number(inp("sh-stroke-w").value) || 4)) } : undefined });
  inp("sh-stroke-on").addEventListener("change", strokeNow);
  for (const id of ["sh-stroke", "sh-stroke-w"]) {
    inp(id).addEventListener("input", () => {
      inp("sh-stroke-on").checked = true;
      strokeNow();
    });
  }
  inp("sh-radius").addEventListener("change", () => {
    const px = Math.max(0, Number(inp("sh-radius").value) || 0);
    look({ radius: px ? fromPx(px) : undefined });
  });
  inp("sh-shadow").addEventListener("change", () => look({ shadow: inp("sh-shadow").checked || undefined }));
  inp("sh-hidden").addEventListener("change", () => look({ hidden: inp("sh-hidden").checked || undefined }));

  // Tabs
  document.querySelectorAll<HTMLButtonElement>("[data-etab]").forEach((b) =>
    b.addEventListener("click", () => {
      if (!b.disabled) setTab(b.dataset.etab as typeof tab);
    }),
  );

  // Under the canvas
  const checker = $("ed-checker-btn");
  checker.addEventListener("click", () => {
    const on = checker.getAttribute("aria-pressed") !== "true";
    checker.setAttribute("aria-pressed", String(on));
    $("ed-canvas").classList.toggle("no-checker", !on);
  });
  const grid = $("ed-grid-btn");
  grid.addEventListener("click", () => {
    const on = grid.getAttribute("aria-pressed") !== "true";
    grid.setAttribute("aria-pressed", String(on));
    $("ed-canvas").classList.toggle("show-grid", on);
  });
  const zoomSel = $<HTMLSelectElement>("ed-zoom");
  zoomSel.addEventListener("change", () => {
    zoom = zoomSel.value === "fit" ? "fit" : Number(zoomSel.value);
    layoutBoard();
  });
  new ResizeObserver(() => drawRulers()).observe($("ed-canvas-wrap"));
  $("ed-canvas-wrap").addEventListener("scroll", () => drawRulers());
}
