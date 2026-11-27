// Pictures inside slides, from the show view's right-click menu: fill the slide, delete, bring to
// front. (Pictures dropped from Media go behind the slide as slide media: media.ts.) The editor can
// still move, resize and style them: editor/objects.ts.
import { type BoxFrame } from "../shared/types";
import { push } from "./frame";
import { itemSong, live, liveOnShown, persist } from "./state";
import { renderStack } from "./show-view";

/** The whole slide. Pictures are drawn to cover their box, so this fills the slide edge to edge. */
export const FULL_FRAME: BoxFrame = { x: 0, y: 0, w: 100, h: 100 };

/** Refreshes the slides, and the screens when the changed slide is on air. */
function changed(item: number, i: number): void {
  persist();
  renderStack();
  if (live.item === item && live.slide === i && liveOnShown()) push();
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
