// Draws the NDI pictures onto a 2D canvas: the lyrics (slide background, see-through where it is
// transparent, plus the text) and the lower third.
// The layout copies render.css and render.ts so NDI looks like the Audience/Key windows:
// sizes are % of the frame height (like `cqh`), boxes are % of the frame, and text shrinks to fit.
import { cssFont } from "./render";
import type { Background, BoxFrame, Frame, FrameObject, ObjectKind, ObjectLook, OverlayPosition, OverlayView, Theme } from "./types";

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Width of a string in pixels, for the font currently set. */
export type Measure = (s: string) => number;

const MARGIN = 6; // .sc-text inset, %
const FOOTER_BOTTOM = 15; // .sc-text.has-footer bottom, %
const FOOTER_SIZE = 3.6; // .sc-footer font-size, % of height
const FOOTER_OFFSET = 5; // .sc-footer bottom, %
const MIN_SIZE = 2;
const SIZE_STEP = 0.5;
const SHADOW = "rgba(0,0,0,0.85)";

/**
 * Lines as the browser lays them out with `white-space: pre-wrap; overflow-wrap: anywhere`:
 * every `\n` starts a line, words wrap at the width, and a word wider than the line breaks by letters.
 */
export function wrapLines(text: string, maxWidth: number, measure: Measure): string[] {
  const out: string[] = [];
  for (const para of text.split("\n")) {
    let line = "";
    for (const word of para.split(" ")) {
      const candidate = line ? `${line} ${word}` : word;
      if (measure(candidate) <= maxWidth) {
        line = candidate;
        continue;
      }
      if (line) out.push(line);
      // The word alone doesn't fit: break it by characters.
      let rest = word;
      while (measure(rest) > maxWidth && rest.length > 1) {
        let n = 1;
        while (n < rest.length && measure(rest.slice(0, n + 1)) <= maxWidth) n++;
        out.push(rest.slice(0, n));
        rest = rest.slice(n);
      }
      line = rest;
    }
    out.push(line);
  }
  return out;
}

/**
 * Like `fit()` in render.ts: starts at `maxSize` (% of frame height) and steps down until the
 * wrapped lines fit the box height, never below 2. `measureAt(px)` gives a measurer for that font size.
 */
export function fitSize(
  text: string,
  maxSize: number,
  box: { w: number; h: number },
  frameH: number,
  lineHeight: number,
  measureAt: (px: number) => Measure,
): { size: number; lines: string[] } {
  let size = maxSize;
  for (;;) {
    const px = (size / 100) * frameH;
    const lines = wrapLines(text, box.w, measureAt(px));
    if (lines.length * px * lineHeight <= box.h || size <= MIN_SIZE) return { size, lines };
    size = Math.max(MIN_SIZE, size - SIZE_STEP);
  }
}

/** The main text box in pixels: the slide's own frame, or the standard margins (smaller with a footer). */
export function boxRect(frame: BoxFrame | undefined, hasFooter: boolean, w: number, h: number): Rect {
  if (frame) return { x: (frame.x / 100) * w, y: (frame.y / 100) * h, w: (frame.w / 100) * w, h: (frame.h / 100) * h };
  const x = (MARGIN / 100) * w;
  const y = (MARGIN / 100) * h;
  const bottom = ((hasFooter ? FOOTER_BOTTOM : MARGIN) / 100) * h;
  return { x, y, w: w - 2 * x, h: h - y - bottom };
}

/** Where an image of `iw`×`ih` goes to cover a `w`×`h` frame, centred and cropped (CSS `object-fit: cover`). */
export function coverRect(iw: number, ih: number, w: number, h: number): Rect {
  const scale = Math.max(w / iw, h / ih);
  const dw = iw * scale;
  const dh = ih * scale;
  return { x: (w - dw) / 2, y: (h - dh) / 2, w: dw, h: dh };
}

const OVERLAY_MARGIN = 0.03;

/**
 * Where an overlay picture goes, like the Audience output's CSS: `size` % of the frame width,
 * 3% in from the edges for a corner, centred, or fitted inside the whole frame for "full".
 */
export function overlayRect(position: OverlayPosition, size: number, iw: number, ih: number, w: number, h: number): Rect {
  if (position === "full") {
    const scale = Math.min(w / iw, h / ih);
    return { x: (w - iw * scale) / 2, y: (h - ih * scale) / 2, w: iw * scale, h: ih * scale };
  }
  const ow = (size / 100) * w;
  const oh = ow * (ih / iw);
  const mx = OVERLAY_MARGIN * w;
  const my = OVERLAY_MARGIN * h;
  const x = position === "center" ? (w - ow) / 2 : position === "tl" || position === "bl" ? mx : w - mx - ow;
  const y = position === "center" ? (h - oh) / 2 : position === "tl" || position === "tr" ? my : h - my - oh;
  return { x, y, w: ow, h: oh };
}

/** Overlay pictures over everything else; `images` holds the loaded pictures by path (missing ones are skipped). */
export function drawOverlays(ctx: CanvasRenderingContext2D, overlays: OverlayView[], w: number, h: number, images: Map<string, HTMLImageElement | null>): void {
  for (const o of overlays) {
    const img = images.get(o.path);
    if (!img || !img.naturalWidth) continue;
    const r = overlayRect(o.position, o.size, img.naturalWidth, img.naturalHeight, w, h);
    ctx.save();
    ctx.globalAlpha = Math.min(1, Math.max(0, o.opacity));
    ctx.drawImage(img, r.x, r.y, r.w, r.h);
    ctx.restore();
  }
}

/**
 * The slide background, as the Audience output shows it. Transparent stays see-through.
 * Video isn't drawn (NDI redraws only when the slide changes), so it stays see-through too.
 * `image` is the background picture, already loaded; without it an image background is left out.
 */
export function drawBackground(ctx: CanvasRenderingContext2D, bg: Background, w: number, h: number, image?: HTMLImageElement | null): void {
  if (bg.kind === "color") {
    ctx.fillStyle = bg.value;
    ctx.fillRect(0, 0, w, h);
  } else if (bg.kind === "image" && image && image.naturalWidth > 0) {
    // Like the Audience output: black behind the picture, in case it has transparent parts.
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, w, h);
    const r = coverRect(image.naturalWidth, image.naturalHeight, w, h);
    ctx.drawImage(image, r.x, r.y, r.w, r.h);
  }
}

/** A picture or video frame filling the canvas like CSS `object-fit: cover`. */
export function drawCover(ctx: CanvasRenderingContext2D, src: CanvasImageSource, iw: number, ih: number, w: number, h: number): void {
  if (!iw || !ih) return;
  const r = coverRect(iw, ih, w, h);
  ctx.drawImage(src, r.x, r.y, r.w, r.h);
}

/** The canvas font string for a theme at a pixel size (normal text is 400, bold 700, as `applyTheme` sets). */
function fontFor(theme: Theme, px: number): string {
  return `${theme.italic ? "italic " : ""}${theme.bold ? 700 : 400} ${px}px ${cssFont(theme.font)}`;
}

/** `ctx.letterSpacing` is missing on older WebKit; tracking is skipped there. */
function setTracking(ctx: CanvasRenderingContext2D, em: number, px: number): void {
  if ("letterSpacing" in ctx) (ctx as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = `${em * px}px`;
}

function setStyle(ctx: CanvasRenderingContext2D, theme: Theme, px: number, frameH: number): void {
  ctx.font = fontFor(theme, px);
  setTracking(ctx, theme.tracking ?? 0, px);
  ctx.fillStyle = theme.color;
  ctx.textBaseline = "middle";
  ctx.textAlign = "left";
  ctx.shadowColor = theme.shadow ? SHADOW : "transparent";
  ctx.shadowOffsetX = 0;
  ctx.shadowOffsetY = theme.shadow ? 0.004 * frameH : 0;
  ctx.shadowBlur = theme.shadow ? 0.012 * frameH : 0;
}

/** Draws lines in a box with the theme's alignment; `top` is where the first line box starts. */
function drawLines(ctx: CanvasRenderingContext2D, lines: string[], theme: Theme, rect: Rect, top: number, px: number, frameH: number): void {
  const lh = px * (theme.lineHeight ?? 1.18);
  const outline = ((theme.outline ?? 0) / 100) * frameH;
  lines.forEach((line, i) => {
    const width = ctx.measureText(line).width;
    const x = theme.align === "left" ? rect.x : theme.align === "right" ? rect.x + rect.w - width : rect.x + (rect.w - width) / 2;
    const y = top + (i + 0.5) * lh;
    if (outline > 0) {
      // -webkit-text-stroke with paint-order: stroke fill: the stroke goes under the fill.
      ctx.strokeStyle = theme.outlineColor ?? "#000";
      ctx.lineWidth = outline;
      ctx.lineJoin = "round";
      ctx.strokeText(line, x, y);
      // The shadow is cast once, by the stroke.
      ctx.save();
      ctx.shadowColor = "transparent";
      ctx.fillText(line, x, y);
      ctx.restore();
    } else {
      ctx.fillText(line, x, y);
    }
  });
}

/** One text block, shrunk to fit its box and placed by the theme's vertical alignment. */
function drawBlock(ctx: CanvasRenderingContext2D, text: string, theme: Theme, rect: Rect, frameH: number): void {
  const shown = theme.upper ? text.toUpperCase() : text;
  const lineHeight = theme.lineHeight ?? 1.18;
  const { size, lines } = fitSize(shown, theme.size, rect, frameH, lineHeight, (px) => {
    ctx.font = fontFor(theme, px);
    setTracking(ctx, theme.tracking ?? 0, px);
    return (s) => ctx.measureText(s).width;
  });
  const px = (size / 100) * frameH;
  setStyle(ctx, theme, px, frameH);
  const height = lines.length * px * lineHeight;
  const valign = theme.valign ?? "middle";
  const top = valign === "top" ? rect.y : valign === "bottom" ? rect.y + rect.h - height : rect.y + (rect.h - height) / 2;
  drawLines(ctx, lines, theme, rect, top, px, frameH);
}

/** Every font a frame's lyrics use, as canvas font strings, so they can be loaded before drawing. */
export function lyricsFonts(f: Frame, h: number): string[] {
  const themes = [f.theme, ...(f.boxes ?? []).filter((b) => b.kind === "text").map((b) => b.theme)];
  return [...new Set(themes.map((t) => fontFor(t, Math.round((t.size / 100) * h))))];
}

/**
 * The lyrics picture for NDI: the slide background (see-through where it's transparent), then the
 * slide text, extra boxes and footer. Blackout sends a fully see-through picture; Clear hides only the text.
 */
export function drawLyrics(
  ctx: CanvasRenderingContext2D,
  f: Frame,
  w: number,
  h: number,
  bgImage?: HTMLImageElement | null,
  overlayImages: Map<string, HTMLImageElement | null> = new Map(),
): void {
  ctx.clearRect(0, 0, w, h);
  if (f.blackout) return;
  drawBackground(ctx, f.bg, w, h, bgImage);
  if (!f.clearText) drawText(ctx, f, w, h);
  drawOverlays(ctx, f.overlays ?? [], w, h, overlayImages);
}

/**
 * Applies an object's rotation, flips, opacity and shadow around the middle of `rect`, then calls
 * `body`. Fill and stroke go on a (rounded) rectangle or ellipse the size of the object.
 */
function withLook(ctx: CanvasRenderingContext2D, look: ObjectLook | undefined, kind: ObjectKind, rect: Rect, frameH: number, body: () => void): void {
  const l = look ?? {};
  if (l.hidden) return;
  ctx.save();
  const cx = rect.x + rect.w / 2;
  const cy = rect.y + rect.h / 2;
  ctx.translate(cx, cy);
  if (l.rotate) ctx.rotate((l.rotate * Math.PI) / 180);
  if (l.flipH || l.flipV) ctx.scale(l.flipH ? -1 : 1, l.flipV ? -1 : 1);
  ctx.translate(-cx, -cy);
  if (l.opacity !== undefined && l.opacity < 1) ctx.globalAlpha *= Math.max(0, l.opacity);
  const u = frameH / 100;
  const path = new Path2D();
  if (kind === "ellipse") path.ellipse(cx, cy, rect.w / 2, rect.h / 2, 0, 0, Math.PI * 2);
  else path.roundRect(rect.x, rect.y, rect.w, rect.h, Math.min((l.radius ?? 0) * u, rect.w / 2, rect.h / 2));
  const fill = l.fill ?? (kind === "rect" || kind === "ellipse" ? "#ffffff" : "");
  if (l.shadow) {
    ctx.shadowColor = "rgba(0,0,0,0.7)";
    ctx.shadowBlur = 1.4 * u;
    ctx.shadowOffsetY = 0.6 * u;
  }
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill(path);
    ctx.shadowColor = "transparent";
  }
  ctx.save();
  if (kind === "image" || (l.radius ?? 0) > 0) ctx.clip(path);
  body();
  ctx.restore();
  ctx.shadowColor = "transparent";
  if (l.stroke && l.stroke.width > 0) {
    // Drawn inside the edge, like the outputs' inset outline.
    ctx.save();
    ctx.clip(path);
    ctx.lineWidth = l.stroke.width * u * 2;
    ctx.strokeStyle = l.stroke.color;
    ctx.stroke(path);
    ctx.restore();
  }
  ctx.restore();
}

/** One slide object: a text box, a shape or a picture. */
function drawObject(ctx: CanvasRenderingContext2D, o: FrameObject, w: number, h: number, images: Map<string, HTMLImageElement | null>): void {
  const rect = boxRect(o.frame, false, w, h);
  withLook(ctx, o, o.kind, rect, h, () => {
    if (o.kind === "text") {
      if (o.text) drawBlock(ctx, o.text, o.theme, rect, h);
    } else if (o.kind === "image" && o.path) {
      const img = images.get(o.path);
      if (img?.naturalWidth) {
        const c = coverRect(img.naturalWidth, img.naturalHeight, rect.w, rect.h);
        ctx.drawImage(img, rect.x + c.x, rect.y + c.y, c.w, c.h);
      }
    }
  });
}

/** Every picture a frame's slide objects show, so they can be loaded before drawing. */
export const objectImages = (f: Frame): string[] => [...new Set((f.boxes ?? []).filter((b) => b.kind === "image" && b.path).map((b) => b.path!))];

/** The slide's objects and text, bottom to top, then the footer. */
export function drawText(ctx: CanvasRenderingContext2D, f: Frame, w: number, h: number, images: Map<string, HTMLImageElement | null> = new Map()): void {
  ctx.save();
  const objs = f.boxes ?? [];
  const below = Math.max(0, f.textBelow ?? 0);
  objs.slice(0, below).forEach((o) => drawObject(ctx, o, w, h, images));
  const main = boxRect(f.textFrame, !!f.footer && !f.textFrame, w, h);
  withLook(ctx, f.textLook, "text", main, h, () => {
    if (f.text) drawBlock(ctx, f.text, f.theme, main, h);
  });
  objs.slice(below).forEach((o) => drawObject(ctx, o, w, h, images));
  if (f.footer) {
    const theme: Theme = { ...f.theme, align: "center" };
    const px = (FOOTER_SIZE / 100) * h;
    const shown = theme.upper ? f.footer.toUpperCase() : f.footer;
    setStyle(ctx, theme, px, h);
    setTracking(ctx, (theme.tracking ?? 0) + 0.04, px);
    const rect: Rect = { x: (MARGIN / 100) * w, y: 0, w: w * (1 - (2 * MARGIN) / 100), h };
    const lines = wrapLines(shown, rect.w, (s) => ctx.measureText(s).width);
    const height = lines.length * px * (theme.lineHeight ?? 1.18);
    ctx.globalAlpha = 0.8;
    drawLines(ctx, lines, theme, rect, h - (FOOTER_OFFSET / 100) * h - height, px, h);
  }
  ctx.restore();
}

const LT_FONT = `"Segoe UI", Arial, sans-serif`;

/** The Stream output's lower third on a transparent background (box at bottom left). */
export function drawLowerThird(ctx: CanvasRenderingContext2D, f: Frame, w: number, h: number): void {
  ctx.clearRect(0, 0, w, h);
  drawLowerThirdOver(ctx, f, w, h);
}

/** The lower third drawn over whatever is already on the canvas. */
export function drawLowerThirdOver(ctx: CanvasRenderingContext2D, f: Frame, w: number, h: number): void {
  const lt = f.lowerThird;
  if (!lt.visible || !lt.text) return;
  const u = h / 100; // 1cqh
  const padY = 1.6 * u;
  const padX = 3 * u;
  const border = 1 * u;
  const maxText = 0.7 * w - 2 * padX - border;
  const mainPx = 5.4 * u;
  const subPx = 3.2 * u;
  const lineH = 1.2; // CSS `line-height: normal`

  ctx.save();
  ctx.textBaseline = "middle";
  ctx.textAlign = "left";
  setTracking(ctx, 0, mainPx);
  ctx.font = `700 ${mainPx}px ${LT_FONT}`;
  const main = wrapLines(lt.text, maxText, (s) => ctx.measureText(s).width);
  const mainW = Math.max(...main.map((l) => ctx.measureText(l).width));
  ctx.font = `400 ${subPx}px ${LT_FONT}`;
  const sub = lt.sub ? wrapLines(lt.sub, maxText, (s) => ctx.measureText(s).width) : [];
  const subW = sub.length ? Math.max(...sub.map((l) => ctx.measureText(l).width)) : 0;

  const boxW = border + 2 * padX + Math.max(mainW, subW);
  const boxH = 2 * padY + main.length * mainPx * lineH + sub.length * subPx * lineH;
  const x = 0.05 * w;
  const y = h - 0.08 * h - boxH;
  ctx.fillStyle = "rgba(10,14,24,0.92)";
  ctx.fillRect(x, y, boxW, boxH);
  ctx.fillStyle = "#4da3ff";
  ctx.fillRect(x, y, border, boxH);

  let top = y + padY;
  const tx = x + border + padX;
  ctx.font = `700 ${mainPx}px ${LT_FONT}`;
  ctx.fillStyle = "#fff";
  for (const line of main) {
    ctx.fillText(line, tx, top + (mainPx * lineH) / 2);
    top += mainPx * lineH;
  }
  ctx.font = `400 ${subPx}px ${LT_FONT}`;
  ctx.fillStyle = "#b9c6dc";
  for (const line of sub) {
    ctx.fillText(line, tx, top + (subPx * lineH) / 2);
    top += subPx * lineH;
  }
  ctx.restore();
}

/** Font strings the lower third uses, to load before the first draw. */
export function lowerThirdFonts(h: number): string[] {
  return [`700 ${Math.round(0.054 * h)}px ${LT_FONT}`, `400 ${Math.round(0.032 * h)}px ${LT_FONT}`];
}
