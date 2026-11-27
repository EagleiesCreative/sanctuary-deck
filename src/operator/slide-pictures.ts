// Pictures inside slides, from the show view: a picture dropped from Media fills the whole slide,
// behind the words, and stays put (no dragging on the thumbnail). The editor can still move,
// resize and style it: editor/objects.ts.
import { uid } from "../shared/store";
import { type BoxFrame, type MediaItem } from "../shared/types";
import { toast } from "./dom";
import { push } from "./frame";
import { itemSong, live, liveOnShown, persist } from "./state";
import { renderStack } from "./show-view";

/** The whole slide. Pictures are drawn to cover their box, so this fills the slide edge to edge. */
export const FULL_FRAME: BoxFrame = { x: 0, y: 0, w: 100, h: 100 };

const isFull = (f: BoxFrame): boolean => f.x === 0 && f.y === 0 && f.w === 100 && f.h === 100;

/** Refreshes the slides, and the screens when the changed slide is on air. */
function changed(item: number, i: number): void {
  persist();
  renderStack();
  if (live.item === item && live.slide === i && liveOnShown()) push();
}

/**
 * Puts a picture from Media inside a slide, filling it behind the words. A picture already filling
 * that slide is replaced rather than stacked under the new one.
 */
export function dropPicture(item: number, i: number, m: MediaItem): void {
  const sl = itemSong(item)?.slides[i];
  if (!sl) return;
  const boxes = (sl.boxes ??= []);
  const k = boxes.findIndex((b) => b.kind === "image" && isFull(b.frame));
  const box = { id: uid(), kind: "image" as const, text: "", path: m.path, frame: { ...FULL_FRAME } };
  if (k >= 0) boxes[k] = box;
  else {
    boxes.unshift(box);
    sl.textBelow = (sl.textBelow ?? 0) + 1;
  }
  changed(item, i);
  toast(`“${m.name}” fills slide ${i + 1}`);
}

/** Makes a picture already on a slide fill the slide. */
export function fitPicture(item: number, i: number, k: number): void {
  const box = itemSong(item)?.slides[i]?.boxes?.[k];
  if (!box?.path) return;
  box.frame = { ...FULL_FRAME };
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
