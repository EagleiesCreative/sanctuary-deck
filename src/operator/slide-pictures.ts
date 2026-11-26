// Pictures inside slides, from the show view: a picture dropped from Media lands where it was
// dropped, and any picture on a slide can be dragged to a new place right on the slide thumbnail.
// (The editor moves, resizes and styles them too: editor/objects.ts.)
import { convertFileSrc } from "@tauri-apps/api/core";
import { uid } from "../shared/store";
import { type BoxFrame, type MediaItem } from "../shared/types";
import { $, toast } from "./dom";
import { push } from "./frame";
import { itemSong, live, liveOnShown, localPath, persist } from "./state";
import { renderStack } from "./show-view";

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

/** A picture's natural size, or nothing when it can't be read. */
function pictureSize(path: string): Promise<{ w: number; h: number } | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img.naturalWidth && img.naturalHeight ? { w: img.naturalWidth, h: img.naturalHeight } : null);
    img.onerror = () => resolve(null);
    img.src = convertFileSrc(localPath(path));
  });
}

/** A frame for a picture: at most half the slide wide (60% tall), centred on a point in % of the slide. */
export function pictureFrame(ratio: number, cx: number, cy: number): BoxFrame {
  const r = ratio > 0 && Number.isFinite(ratio) ? ratio : 16 / 9;
  let w = 50;
  let h = (w * 16) / 9 / r;
  if (h > 60) {
    h = 60;
    w = (h * r * 9) / 16;
  }
  return { x: clamp(cx - w / 2, 0, 100 - w), y: clamp(cy - h / 2, 0, 100 - h), w, h };
}

/** A frame that shows the whole picture as large as the slide allows, centred (like "fit"). */
export function fitFrame(ratio: number): BoxFrame {
  const r = ratio > 0 && Number.isFinite(ratio) ? ratio : 16 / 9;
  // In % of the slide: width % = height % × ratio × 9/16.
  let w = 100;
  let h = (100 * 16) / 9 / r;
  if (h > 100) {
    h = 100;
    w = (100 * r * 9) / 16;
  }
  return { x: (100 - w) / 2, y: (100 - h) / 2, w, h };
}

/** Refreshes the slides, and the screens when the changed slide is on air. */
function changed(item: number, i: number): void {
  persist();
  renderStack();
  if (live.item === item && live.slide === i && liveOnShown()) push();
}

/**
 * Puts a picture from Media inside a slide: centred where it was dropped (a point on the card's
 * thumbnail), or, with `at` "fit", filling the slide (a slide made for it).
 */
export async function dropPicture(item: number, i: number, m: MediaItem, at: { x: number; y: number } | "fit"): Promise<void> {
  const sl = itemSong(item)?.slides[i];
  if (!sl) return;
  const size = await pictureSize(m.path);
  const ratio = size ? size.w / size.h : 16 / 9;
  const f = at === "fit" ? fitFrame(ratio) : pictureFrame(ratio, at.x, at.y);
  (sl.boxes ??= []).push({ id: uid(), kind: "image", text: "", path: m.path, frame: f });
  changed(item, i);
  toast(at === "fit" ? `“${m.name}” is now slide ${i + 1}` : `“${m.name}” is on slide ${i + 1}: drag it to move it, or right-click for more`);
}

/** Resizes a picture already on a slide to fill the slide, keeping its shape. */
export async function fitPicture(item: number, i: number, k: number): Promise<void> {
  const box = itemSong(item)?.slides[i]?.boxes?.[k];
  if (!box?.path) return;
  const size = await pictureSize(box.path);
  box.frame = fitFrame(size ? size.w / size.h : box.frame.w / box.frame.h / (9 / 16));
  changed(item, i);
}

/** Removes one object from a slide. */
export function deleteObject(item: number, i: number, k: number): void {
  const sl = itemSong(item)?.slides[i];
  if (!sl?.boxes?.[k]) return;
  sl.boxes.splice(k, 1);
  if (sl.textBelow && k < sl.textBelow) sl.textBelow--;
  changed(item, i);
}

/** Puts an object in front of the others on its slide. */
export function bringToFront(item: number, i: number, k: number): void {
  const sl = itemSong(item)?.slides[i];
  if (!sl?.boxes?.[k]) return;
  const [b] = sl.boxes.splice(k, 1);
  if (sl.textBelow && k < sl.textBelow) sl.textBelow--;
  sl.boxes.push(b);
  changed(item, i);
}

/** Dragging a picture already on a slide moves it there. A press without a move still puts the slide live. */
export function initSlidePictures(): void {
  const stack = $("stack");
  let drag: { el: HTMLElement; item: number; i: number; k: number; x: number; y: number; from: BoxFrame; rect: DOMRect; moved: boolean } | null = null;
  let swallowClick = false;

  const frameAt = (d: NonNullable<typeof drag>, e: PointerEvent): BoxFrame => {
    const dx = ((e.clientX - d.x) / d.rect.width) * 100;
    const dy = ((e.clientY - d.y) / d.rect.height) * 100;
    return { ...d.from, x: clamp(d.from.x + dx, -d.from.w / 2, 100 - d.from.w / 2), y: clamp(d.from.y + dy, -d.from.h / 2, 100 - d.from.h / 2) };
  };

  stack.addEventListener("pointerdown", (e) => {
    const el = (e.target as HTMLElement).closest<HTMLElement>("[data-box]");
    const card = el?.closest<HTMLElement>(".slide[data-item]");
    if (e.button !== 0 || !el || !card) return;
    const item = Number(card.dataset.item);
    const i = Number(card.dataset.i);
    const k = Number(el.dataset.box);
    const box = itemSong(item)?.slides[i]?.boxes?.[k];
    const thumb = card.querySelector<HTMLElement>(".thumb");
    if (!box || !thumb) return;
    drag = { el, item, i, k, x: e.clientX, y: e.clientY, from: { ...box.frame }, rect: thumb.getBoundingClientRect(), moved: false };
  });
  window.addEventListener("pointermove", (e) => {
    if (!drag) return;
    if (!drag.moved) {
      if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 4) return;
      drag.moved = true;
      drag.el.classList.add("moving");
      document.body.classList.add("picture-moving");
    }
    e.preventDefault();
    const f = frameAt(drag, e);
    drag.el.style.left = `${f.x}%`;
    drag.el.style.top = `${f.y}%`;
  });
  const end = (e: PointerEvent | null): void => {
    const d = drag;
    drag = null;
    if (!d?.moved) return;
    document.body.classList.remove("picture-moving");
    // The release also clicks the card, which would put the slide on air.
    swallowClick = true;
    window.setTimeout(() => (swallowClick = false), 0);
    const box = itemSong(d.item)?.slides[d.i]?.boxes?.[d.k];
    if (e && box) box.frame = frameAt(d, e);
    changed(d.item, d.i);
  };
  window.addEventListener("pointerup", (e) => end(e));
  window.addEventListener("pointercancel", () => end(null));
  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && drag?.moved) end(null);
  });
  stack.addEventListener(
    "click",
    (e) => {
      if (!swallowClick) return;
      e.stopPropagation();
      e.preventDefault();
    },
    true,
  );
}
