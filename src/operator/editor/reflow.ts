// ---------------------------------------------------------------- reflow view

// The Reflow tab: every slide as a numbered row of text, grouped under a coloured strip with the
// group's name (Verse 1, Chorus…), next to the slides as they will look. Typing edits the slide
// directly; a blank line or "Insert slide break" splits a slide, Backspace at the start of a slide
// joins it to the one before, and a slide can be dragged (by its header or its picture) to a new place. The hidden #ed-lyrics text is kept in step, since saving reads it.
import { slidesToLyrics } from "../../shared/store";
import { continuationSlide } from "../../shared/variables";
import type { Slide } from "../../shared/types";
import { $, esc, plural, tagColor } from "../dom";
import { slideCard } from "../show-view";
import { ed, edLyrics } from "./editor";
import { remember } from "./undo";

const STANDARD_GROUPS = ["Verse 1", "Verse 2", "Verse 3", "Pre-Chorus", "Chorus", "Bridge", "Tag", "Intro", "Outro", "Ending"];

/** The row the caret was last in, so "Insert slide break" knows where to split. */
let lastRow = 0;
let lastCaret = 0;

const list = (): HTMLElement => $("rf-list");
const rowText = (i: number): HTMLTextAreaElement | null => list().querySelector<HTMLTextAreaElement>(`.rf-text[data-i="${i}"]`);

function syncLyrics(): void {
  edLyrics.value = slidesToLyrics(ed.draft.slides);
}

/** Grows a row's box to fit its lines. */
function fit(t: HTMLTextAreaElement): void {
  t.style.height = "auto";
  t.style.height = `${t.scrollHeight}px`;
}

function groupOptions(current: string): string {
  const used = ed.draft.slides.map((s) => s.label).filter((l) => !/^Slide \d+$/.test(l));
  const all = [...new Set([...used, ...STANDARD_GROUPS])];
  if (!all.includes(current)) all.unshift(current);
  return all.map((g) => `<option${g === current ? " selected" : ""}>${esc(g)}</option>`).join("");
}

function row(sl: Slide, i: number): string {
  return `<div class="rf-row" role="listitem" data-i="${i}">
    <div class="rf-head" title="Drag to move this slide">
      <span class="rf-n">${i + 1}</span>
      <select class="rf-grp" data-i="${i}" aria-label="Group of slide ${i + 1}">${groupOptions(sl.label)}</select>
    </div>
    <textarea class="rf-text" data-i="${i}" rows="1" spellcheck="false" aria-label="Slide ${i + 1} text">${esc(sl.text)}</textarea>
  </div>`;
}

/** The rows, with consecutive slides of one group under a single strip. */
function renderList(): void {
  const slides = ed.draft.slides;
  const out: string[] = [];
  for (let i = 0; i < slides.length; ) {
    const label = slides[i].label;
    let j = i;
    const rows: string[] = [];
    while (j < slides.length && slides[j].label === label) rows.push(row(slides[j], j++));
    out.push(`<div class="rf-group" style="--tag:${tagColor(label, ed.draft.kind)}">
      <div class="rf-strip" title="${esc(label)}"><span>${esc(label)}</span></div>
      <div class="rf-rows">${rows.join("")}</div>
    </div>`);
    i = j;
  }
  list().innerHTML = out.join("");
  list().querySelectorAll<HTMLTextAreaElement>(".rf-text").forEach(fit);
}

function renderThumbs(): void {
  $("ed-count").textContent = plural(ed.draft.slides.length, "slide");
  $("ed-slides").innerHTML = ed.draft.slides.map((sl, i) => slideCard(ed.draft, sl, i, {})).join("");
}

/** Redraws the whole Reflow tab from the draft. */
export function renderReflowPreview(): void {
  syncLyrics();
  renderList();
  renderThumbs();
}

/** Puts the caret in slide `i`, at `at` characters (the end when left out). */
export function focusRow(i: number, at?: number): void {
  const t = rowText(Math.max(0, Math.min(ed.draft.slides.length - 1, i)));
  if (!t) return;
  t.focus();
  const pos = at ?? t.value.length;
  t.setSelectionRange(pos, pos);
  t.scrollIntoView({ block: "nearest" });
}

/** Splits slide `i` at `at`: the rest becomes a new slide in the same group. */
function splitAt(i: number, at: number): void {
  const sl = ed.draft.slides[i];
  if (!sl) return;
  remember();
  const rest = sl.text.slice(at).replace(/^\s+/, "");
  sl.text = sl.text.slice(0, at).replace(/\s+$/, "");
  // Only the words move: the new slide is laid out like this one, other boxes included.
  ed.draft.slides.splice(i + 1, 0, continuationSlide(sl, sl.label, rest));
  renderReflowPreview();
  focusRow(i + 1, 0);
}

/** Joins slide `i` onto the one before it. */
function joinPrevious(i: number): void {
  const prev = ed.draft.slides[i - 1];
  const sl = ed.draft.slides[i];
  if (!prev || !sl) return;
  remember();
  const at = prev.text.length;
  prev.text = [prev.text, sl.text].filter((t) => t.trim()).join("\n");
  ed.draft.slides.splice(i, 1);
  renderReflowPreview();
  focusRow(i - 1, at && sl.text.trim() ? at + 1 : at);
}

// ---- drag to reorder (pointer events: HTML drag and drop doesn't fire on Windows while file drop is on)

/** Moves slide `from` to sit before slide `to` (`to` = length puts it last). It keeps its group. */
function moveSlide(from: number, to: number): void {
  const slides = ed.draft.slides;
  if (from === to || from + 1 === to) return;
  remember();
  const [sl] = slides.splice(from, 1);
  slides.splice(to > from ? to - 1 : to, 0, sl);
  renderReflowPreview();
}

/** Where a drop at (x, y) would put the slide: an index in 0..length, plus the element to mark. */
function dropTarget(x: number, y: number): { to: number; el: HTMLElement; after: boolean } | null {
  const hit = document.elementFromPoint(x, y) as HTMLElement | null;
  const rowEl = hit?.closest<HTMLElement>(".rf-row");
  if (rowEl) {
    const r = rowEl.getBoundingClientRect();
    const after = y > r.top + r.height / 2;
    return { to: Number(rowEl.dataset.i) + (after ? 1 : 0), el: rowEl, after };
  }
  const card = hit?.closest<HTMLElement>("#ed-slides .slide");
  if (card) {
    const r = card.getBoundingClientRect();
    const after = x > r.left + r.width / 2;
    return { to: [...$("ed-slides").children].indexOf(card) + (after ? 1 : 0), el: card, after };
  }
  return null;
}

/** Set after a drag so the click that ends it doesn't also jump to the slide. */
let justDragged = false;

function startDrag(from: number, e: PointerEvent, source: HTMLElement): void {
  const x0 = e.clientX;
  const y0 = e.clientY;
  let dragging = false;
  let mark: HTMLElement | null = null;
  const clear = (): void => mark?.classList.remove("drop-before", "drop-after");
  const move = (ev: PointerEvent): void => {
    if (!dragging && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 5) return;
    if (!dragging) {
      dragging = true;
      source.classList.add("dragging");
      document.body.classList.add("rf-dragging");
    }
    clear();
    const t = dropTarget(ev.clientX, ev.clientY);
    mark = t?.el ?? null;
    mark?.classList.add(t?.after ? "drop-after" : "drop-before");
  };
  const up = (ev: PointerEvent): void => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    clear();
    source.classList.remove("dragging");
    document.body.classList.remove("rf-dragging");
    if (!dragging) return;
    justDragged = true;
    setTimeout(() => (justDragged = false), 0);
    const t = dropTarget(ev.clientX, ev.clientY);
    if (t) moveSlide(from, t.to);
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
}

/** Wires the Reflow tab. Called once from wiring.ts. */
export function initReflow(): void {
  const host = list();
  host.addEventListener("input", (e) => {
    const t = e.target as HTMLTextAreaElement;
    if (!t.classList.contains("rf-text")) return;
    const i = Number(t.dataset.i);
    const sl = ed.draft.slides[i];
    if (!sl) return;
    // A blank line starts a new slide, as in pasted lyrics.
    const blank = /\n[ \t]*\n/.exec(t.value);
    if (blank) {
      sl.text = t.value;
      return splitAt(i, blank.index);
    }
    sl.text = t.value;
    fit(t);
    syncLyrics();
    renderThumbs();
  });
  host.addEventListener("keydown", (e) => {
    const t = e.target as HTMLTextAreaElement;
    if (!t.classList.contains("rf-text")) return;
    const i = Number(t.dataset.i);
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      splitAt(i, t.selectionStart);
    } else if (e.key === "Backspace" && t.selectionStart === 0 && t.selectionEnd === 0 && i > 0) {
      e.preventDefault();
      joinPrevious(i);
    } else if (e.key === "ArrowUp" && t.selectionStart === 0 && i > 0) {
      e.preventDefault();
      focusRow(i - 1);
    } else if (e.key === "ArrowDown" && t.selectionEnd === t.value.length && i < ed.draft.slides.length - 1) {
      e.preventDefault();
      focusRow(i + 1, 0);
    }
  });
  // Remember where the caret was, for the break button.
  const note = (e: Event): void => {
    const t = e.target as HTMLTextAreaElement;
    if (!t.classList?.contains("rf-text")) return;
    lastRow = Number(t.dataset.i);
    lastCaret = t.selectionStart;
  };
  host.addEventListener("keyup", note);
  host.addEventListener("click", note);
  host.addEventListener("focusin", note);
  host.addEventListener("change", (e) => {
    const s = e.target as HTMLSelectElement;
    if (!s.classList.contains("rf-grp")) return;
    remember();
    ed.draft.slides[Number(s.dataset.i)].label = s.value;
    renderReflowPreview();
  });
  // Drag a slide by its header row on the left, or by its picture on the right.
  host.addEventListener("pointerdown", (e) => {
    const head = (e.target as HTMLElement).closest<HTMLElement>(".rf-head");
    if (!head || e.button !== 0 || (e.target as HTMLElement).closest("select")) return;
    const rowEl = head.closest<HTMLElement>(".rf-row")!;
    e.preventDefault();
    startDrag(Number(rowEl.dataset.i), e, rowEl);
  });
  $("ed-slides").addEventListener("pointerdown", (e) => {
    const card = (e.target as HTMLElement).closest<HTMLElement>(".slide");
    if (!card || e.button !== 0) return;
    e.preventDefault();
    startDrag([...$("ed-slides").children].indexOf(card), e, card);
  });
  const brk = $("rf-break");
  // Keep the caret in the text while the button is pressed.
  brk.addEventListener("mousedown", (e) => e.preventDefault());
  brk.addEventListener("click", () => splitAt(lastRow, lastCaret));
  // Clicking a slide on the right goes to its text.
  $("ed-slides").addEventListener("click", (e) => {
    const card = (e.target as HTMLElement).closest<HTMLElement>(".slide");
    if (!card || justDragged) return;
    const i = [...$("ed-slides").children].indexOf(card);
    if (i >= 0) focusRow(i);
  });
  const zoom = $<HTMLInputElement>("rf-zoom");
  zoom.addEventListener("input", () => $("ed-slides").style.setProperty("--card", `${zoom.value}px`));
}
