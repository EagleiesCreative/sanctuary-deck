// ---------------------------------------------------------------- slide objects

// Text boxes, shapes and pictures on a slide: how their look (rotation, opacity, fill, stroke,
// corners, shadow) becomes CSS, shared by the outputs (render.ts), the editor canvas and the slide
// thumbnails. NDI draws the same look on a canvas in canvas-render.ts.
import type { BoxFrame, FrameObject, ObjectKind, ObjectLook, TextBox } from "./types";

/** Turns a length in % of the screen height into CSS for the element's container. */
export type Unit = (pctOfHeight: number) => string;
/** Outputs and the editor canvas size from their container's height. */
export const CQH: Unit = (v) => `${v}cqh`;
/** Thumbnails are sized by their width (16:9). */
export const CQW: Unit = (v) => `${(v * 0.5625).toFixed(3)}cqw`;

export const kindOf = (b: { kind?: ObjectKind }): ObjectKind => b.kind ?? "text";
export const isShape = (k: ObjectKind): boolean => k === "rect" || k === "ellipse";

/** The look settings of an object, without its other fields. */
export function lookOf(o: ObjectLook): ObjectLook {
  const { rotate, flipH, flipV, opacity, fill, stroke, radius, shadow, hidden } = o;
  return { rotate, flipH, flipV, opacity, fill, stroke, radius, shadow, hidden };
}

/** The CSS for an object's look, as declarations. */
export function lookCss(look: ObjectLook | undefined, kind: ObjectKind, u: Unit): string {
  const l = look ?? {};
  const out: string[] = [];
  const t: string[] = [];
  if (l.rotate) t.push(`rotate(${l.rotate}deg)`);
  if (l.flipH || l.flipV) t.push(`scale(${l.flipH ? -1 : 1},${l.flipV ? -1 : 1})`);
  if (t.length) out.push(`transform:${t.join(" ")}`);
  if (l.opacity !== undefined && l.opacity < 1) out.push(`opacity:${Math.max(0, l.opacity)}`);
  if (l.hidden) out.push("visibility:hidden");
  const fill = l.fill ?? (isShape(kind) ? "#ffffff" : "");
  if (fill) out.push(`background-color:${fill}`);
  if (l.stroke && l.stroke.width > 0) out.push(`box-shadow:inset 0 0 0 ${u(l.stroke.width)} ${l.stroke.color}`);
  if (kind === "ellipse") out.push("border-radius:50%");
  else if (l.radius) out.push(`border-radius:${u(l.radius)}`);
  if (l.shadow) out.push(`filter:drop-shadow(0 ${u(0.6)} ${u(1.4)} rgba(0,0,0,0.7))`);
  if (l.radius || kind === "ellipse" || kind === "image") out.push("overflow:hidden");
  return out.join(";");
}

/** Applies an object's look to an element, replacing what an earlier call set. */
export function applyLook(el: HTMLElement, look: ObjectLook | undefined, kind: ObjectKind, u: Unit = CQH): void {
  for (const p of ["transform", "opacity", "visibility", "background-color", "box-shadow", "border-radius", "filter", "overflow"]) el.style.removeProperty(p);
  const css = lookCss(look, kind, u);
  if (css) el.style.cssText += `;${css}`;
}

export function placeObject(el: HTMLElement, fr: BoxFrame): void {
  el.style.position = "absolute";
  el.style.inset = "auto";
  el.style.left = `${fr.x}%`;
  el.style.top = `${fr.y}%`;
  el.style.width = `${fr.w}%`;
  el.style.height = `${fr.h}%`;
}

/** A shape or a picture as an element (text boxes are built by their renderer). `src` turns a file into a URL. */
export function mountShape(host: HTMLElement, o: FrameObject, src: (path: string) => string): HTMLElement {
  const el = document.createElement("div");
  el.className = `sc-obj sc-${o.kind}`;
  placeObject(el, o.frame);
  if (o.kind === "image" && o.path) {
    const img = document.createElement("img");
    img.src = src(o.path);
    img.alt = "";
    img.draggable = false;
    el.append(img);
  }
  applyLook(el, o, o.kind);
  host.append(el);
  return el;
}

/** A shape or picture as HTML, for slide thumbnails. `attrs` adds attributes to its element. */
export function shapeHtml(o: { kind?: ObjectKind; frame: BoxFrame; path?: string } & ObjectLook, src: (path: string) => string, attrs = ""): string {
  const kind = kindOf(o);
  const f = o.frame;
  const style = `position:absolute;left:${f.x}%;top:${f.y}%;width:${f.w}%;height:${f.h}%;${lookCss(o, kind, CQW)}`;
  const img = kind === "image" && o.path ? `<img src="${src(o.path).replace(/"/g, "&quot;")}" alt="" draggable="false" />` : "";
  return `<div class="sc-obj sc-${kind}"${attrs ? ` ${attrs}` : ""} style="${style}">${img}</div>`;
}

const KIND_NAMES: Record<ObjectKind, string> = { text: "Text", rect: "Rectangle", ellipse: "Ellipse", image: "Picture" };

/** What the Objects list calls an object: its own name, else its words or file, else its kind. */
export function objectName(b: Pick<TextBox, "kind" | "name" | "text" | "path" | "variable">): string {
  if (b.name) return b.name;
  if (b.variable?.trim()) return `{${b.variable.trim()}}`;
  const kind = kindOf(b);
  if (kind === "text" && b.text.trim()) return b.text.trim().split("\n")[0].slice(0, 40);
  if (kind === "image" && b.path) return b.path.split(/[\\/]/).pop() ?? KIND_NAMES.image;
  return KIND_NAMES[kind];
}

export const kindName = (k: ObjectKind): string => KIND_NAMES[k];
