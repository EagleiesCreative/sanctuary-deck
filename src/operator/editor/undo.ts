import { slidesToLyrics } from "../../shared/store";
import { type Song } from "../../shared/types";
import { ed, edLyrics } from "./editor";
import { $ } from "../dom";
import { refreshEditor } from "./split";
import { ui } from "../state";

// ---- undo / redo for the whole draft: typing, slides and formatting

let burstTimer = 0;
/** State other modules change; a module-level `let` can't be reassigned from outside. */
export const hist = {
  undoStack: [] as string[],
  redoStack: [] as string[],
  lastUndoAt: 0,
};
const snapState = (): string => JSON.stringify({ draft: ed.draft, cur: ed.cur });

export function remember(): void {
  hist.undoStack.push(snapState());
  if (hist.undoStack.length > 200) hist.undoStack.shift();
  hist.redoStack = [];
}
/** One undo step for a burst of edits, such as typing a word or dragging a slider. */
export function burst(): void {
  if (!burstTimer) remember();
  window.clearTimeout(burstTimer);
  burstTimer = window.setTimeout(() => (burstTimer = 0), 800);
}
function restoreState(s: string): void {
  const v = JSON.parse(s) as { draft: Song; cur: number };
  ed.draft = v.draft;
  ed.cur = Math.min(v.cur, ed.draft.slides.length - 1);
  $<HTMLInputElement>("ed-title").value = ed.draft.title;
  $<HTMLInputElement>("ed-author").value = ed.draft.author;
  if (ed.edView === "reflow") edLyrics.value = slidesToLyrics(ed.draft.slides);
  refreshEditor();
}
export function undoEdit(): void {
  if (!hist.undoStack.length) return;
  window.clearTimeout(burstTimer);
  burstTimer = 0;
  hist.redoStack.push(snapState());
  restoreState(hist.undoStack.pop()!);
}
export function redoEdit(): void {
  if (!hist.redoStack.length) return;
  hist.undoStack.push(snapState());
  restoreState(hist.redoStack.pop()!);
}
/** Undo/Redo from the menu: text fields use their own undo, the slide editor uses its history. */
export function menuUndo(redo: boolean): void {
  if (Date.now() - hist.lastUndoAt < 300) return; // the key press already handled it
  const a = document.activeElement as HTMLElement | null;
  if (a && (a.tagName === "INPUT" || a.tagName === "TEXTAREA")) document.execCommand(redo ? "redo" : "undo");
  else if (ui.editMode && ed.edView === "edit") (redo ? redoEdit : undoEdit)();
}
