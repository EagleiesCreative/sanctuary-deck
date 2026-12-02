import { mountBackground } from "../../shared/render";
import { uid, parseLyrics, slidesToLyrics } from "../../shared/store";
import { slideLayout } from "../../shared/variables";
import { type Theme, type Background, type Song, DEFAULT_BG, type Slide, LYRICS_BG } from "../../shared/types";
import { ask, open } from "@tauri-apps/plugin-dialog";
import { curSlide, edText, ed, clone, renderStrip, renderCanvas, MAIN, placeCaretAtEnd, edLyrics, blankSlide, type EdMode, cleanText, extraBox, scopeSlides, snapshotEditor } from "./editor";
import { remember, hist } from "./undo";
import { renderReflowPreview, focusRow } from "./reflow";
import { toast, $, IMAGE_EXT, VIDEO_EXT } from "../dom";
import { renderPlaylist, renderStack } from "../show-view";
import { renderFormat, closeFontPop } from "./fonts";
import { setModeTabs } from "../tabs";
import { pst } from "./presets";
import { ui, lib, persist, itemSong, live, editable, liveItems, liveSong } from "../state";
import { renderLibrary } from "../library";
import { push } from "../frame";
import { intoMediaFolderOne } from "../media-folder";

// ---- split and merge

/** Where the caret sits in the slide text, counted in characters. */
function caretOffset(): number {
  const sel = window.getSelection();
  const sl = curSlide();
  if (!sel?.rangeCount || !edText.contains(sel.anchorNode)) return sl?.text.length ?? 0;
  const r = sel.getRangeAt(0);
  const pre = r.cloneRange();
  pre.selectNodeContents(edText);
  pre.setEnd(r.startContainer, r.startOffset);
  return pre.toString().length;
}

/** Moves the text after the caret into a new slide right after this one. */
export function splitSlide(): void {
  const sl = curSlide();
  if (!sl) return;
  remember();
  const at = caretOffset();
  const rest = sl.text.slice(at).replace(/^\s+/, "");
  sl.text = sl.text.slice(0, at).replace(/\s+$/, "");
  // The new slide keeps this one's layout: style, position and its other boxes (worship leader, copyright…).
  ed.draft.slides.splice(ed.cur + 1, 0, { ...clone(sl), ...slideLayout(sl), id: uid(), text: rest });
  selectSlide(ed.cur + 1, false);
  edText.focus();
  const range = document.createRange();
  range.selectNodeContents(edText);
  range.collapse(true);
  window.getSelection()?.removeAllRanges();
  window.getSelection()?.addRange(range);
}

export function mergeNext(): void {
  const sl = curSlide();
  const nextSlide = ed.draft.slides[ed.cur + 1];
  if (!sl || !nextSlide) {
    toast("This is the last slide");
    return;
  }
  remember();
  sl.text = [sl.text, nextSlide.text].filter((t) => t.trim()).join("\n");
  ed.draft.slides.splice(ed.cur + 1, 1);
  selectSlide(ed.cur);
}

// The Reflow tab lives in reflow.ts; callers keep importing it from here.
export { renderReflowPreview } from "./reflow";

/** Redraws whichever editor view is showing. */
export function refreshEditor(): void {
  if (ed.edView === "edit") {
    renderStrip();
    renderCanvas();
    renderFormat();
  } else renderReflowPreview();
}

/**
 * Makes slide `i` current. "toggle" (Cmd/Ctrl-click) adds or removes it from the picked slides,
 * "range" (Shift-click) picks every slide between the current one and `i`; "one" picks just `i`.
 */
export function selectSlide(i: number, focusText = true, mode: "one" | "toggle" | "range" = "one"): void {
  ed.selBox = MAIN;
  const target = Math.max(0, Math.min(ed.draft.slides.length - 1, i));
  const id = (n: number): string | undefined => ed.draft.slides[n]?.id;
  if (mode === "one") ed.picked = new Set([id(target)!].filter(Boolean));
  else {
    if (!ed.picked.has(id(ed.cur) ?? "")) ed.picked = new Set([id(ed.cur)!].filter(Boolean));
    if (mode === "range") {
      const [a, b] = ed.cur < target ? [ed.cur, target] : [target, ed.cur];
      for (let n = a; n <= b; n++) ed.picked.add(id(n)!);
    } else if (ed.picked.has(id(target)!) && ed.picked.size > 1) {
      ed.picked.delete(id(target)!);
      // Unpicking the current slide moves "current" to another picked one.
      if (target === ed.cur) {
        const next = ed.draft.slides.findIndex((s) => ed.picked.has(s.id));
        ed.cur = next >= 0 ? next : ed.cur;
        refreshEditor();
        return;
      }
      refreshEditor();
      return;
    } else ed.picked.add(id(target)!);
    focusText = false; // typing would only reach one slide; keep focus on the strip
  }
  ed.cur = target;
  refreshEditor();
  document.querySelector(`#ed-strip [data-i="${ed.cur}"]`)?.scrollIntoView({ block: "nearest" });
  if (focusText) placeCaretAtEnd(edText);
}

/**
 * Reflow text back into slides. Only the main text changes: each slide keeps its own formatting,
 * picture and other boxes by position, and slides added at the end are laid out like the last one.
 */
export function lyricsToDraft(): void {
  const parsed = parseLyrics(edLyrics.value);
  const last = ed.draft.slides[ed.draft.slides.length - 1];
  parsed.forEach((sl, i) => {
    const old = ed.draft.slides[i];
    if (!old) {
      Object.assign(sl, slideLayout(last));
      return;
    }
    if (old.style) sl.style = old.style;
    if (old.bg) sl.bg = old.bg;
    if (old.footer) sl.footer = old.footer;
    if (old.frame) sl.frame = old.frame;
    if (old.boxes) sl.boxes = old.boxes;
    if (old.textBelow) sl.textBelow = old.textBelow;
    if (old.textLook) sl.textLook = old.textLook;
    if (old.presetId) sl.presetId = old.presetId;
    if (old.audio) sl.audio = old.audio;
    if (old.media) sl.media = old.media;
  });
  ed.draft.slides = parsed.length ? parsed : [blankSlide()];
  ed.cur = Math.min(ed.cur, ed.draft.slides.length - 1);
}

export function setEdView(mode: EdMode): void {
  if (mode === "reflow" && ed.edView !== "reflow") {
    ed.draft.slides.forEach((s) => (s.text = cleanText(s.text)));
    edLyrics.value = slidesToLyrics(ed.draft.slides);
  }
  ed.edView = mode;
  $("ed-visual").hidden = mode !== "edit";
  $("ed-reflow-view").hidden = mode !== "reflow";
  setModeTabs(mode);
  refreshEditor();
}

/** Formatting goes to the current slide, or to the presentation (clearing those settings on every slide). */
export function applyStyle(patch: Partial<Theme>): void {
  if (ed.selBox !== MAIN) {
    const b = extraBox(ed.selBox);
    if (b) b.style = { ...b.style, ...patch };
    refreshEditor();
    return;
  }
  const sl = curSlide();
  if (ed.scope === "slide" && sl) for (const s of scopeSlides()) s.style = { ...s.style, ...patch };
  else {
    ed.draft.style = { ...ed.draft.style, ...patch };
    for (const s of ed.draft.slides) {
      // A slide with its own preset would hide the change, so it takes the setting directly.
      if (s.presetId) {
        s.style = { ...s.style, ...patch };
        continue;
      }
      if (!s.style) continue;
      for (const k of Object.keys(patch)) delete (s.style as Record<string, unknown>)[k];
      if (!Object.keys(s.style).length) delete s.style;
    }
  }
  refreshEditor();
}

export function applyBg(bg: Background): void {
  const sl = curSlide();
  if (ed.scope === "slide" && sl) for (const s of scopeSlides()) s.bg = bg;
  else {
    ed.draft.bg = bg;
    for (const s of ed.draft.slides) delete s.bg;
  }
  refreshEditor();
}

export function openEditor(song: Song | null, init?: { title?: string; lyrics?: string }, mode: EdMode = "edit"): void {
  ed.editing = song;
  ed.draft = song
    ? clone(song)
    : {
        id: "draft",
        kind: "song",
        title: init?.title ?? "",
        author: "",
        bg: { ...LYRICS_BG },
        slides: init?.lyrics ? parseLyrics(init.lyrics) : [],
      };
  if (!ed.draft.slides.length) ed.draft.slides = [blankSlide()];
  ed.cur = 0;
  ed.picked = new Set();
  ed.scope = "slide";
  ed.edView = "edit";
  ed.canvasBgKey = "";
  hist.undoStack = [];
  hist.redoStack = [];
  pst.renamingPreset = "";
  ed.selBox = MAIN;
  ed.boxKey = "";
  closeFontPop();
  $("pr-new").hidden = true;
  $<HTMLInputElement>("ed-title").value = ed.draft.title;
  $<HTMLInputElement>("ed-author").value = ed.draft.author;
  $("ed-delete").hidden = !song;

  ui.editMode = true;
  $("app").classList.add("editing");
  $("editor-view").hidden = false;
  setEdView(mode);
  ed.editorSnapshot = snapshotEditor();

  if (mode === "reflow") {
    if (song) $<HTMLInputElement>("ed-lines").focus();
    else focusRow(0);
  }
  else if (!song && !init) $<HTMLInputElement>("ed-title").focus();
  else placeCaretAtEnd(edText);
}

function closeEditor(): void {
  ui.editMode = false;
  ed.editing = null;
  $("editor-view").hidden = true;
  $("app").classList.remove("editing");
  mountBackground($("ed-canvas-bg"), DEFAULT_BG); // stops a background video
  ed.canvasBgKey = "";
  setModeTabs("show");
}

export async function cancelEditor(): Promise<boolean> {
  if (ed.edView === "reflow") lyricsToDraft();
  if (snapshotEditor() !== ed.editorSnapshot && !(await ask("Discard your changes?", { title: "Sanctuary Deck", kind: "warning" }))) return false;
  closeEditor();
  return true;
}

/** Inserts a `[Group]` line at the caret, on its own paragraph, numbering Verses. */
export function insertTag(tag: string): void {
  const label = tag === "Verse" ? `Verse ${(edLyrics.value.match(/^\[Verse\b/gim)?.length ?? 0) + 1}` : tag;
  const pos = edLyrics.selectionStart;
  const before = edLyrics.value.slice(0, pos).replace(/\s+$/, "");
  const after = edLyrics.value.slice(pos).replace(/^\s+/, "");
  const insert = `${before ? "\n\n" : ""}[${label}]\n`;
  edLyrics.value = before + insert + after;
  const caret = (before + insert).length;
  edLyrics.focus();
  edLyrics.setSelectionRange(caret, caret);
  lyricsToDraft();
  renderReflowPreview();
}

export async function pickBackground(kind: "image" | "video"): Promise<void> {
  const extensions = kind === "image" ? IMAGE_EXT : VIDEO_EXT;
  const picked = await open({ multiple: false, filters: [{ name: kind === "image" ? "Images" : "Videos", extensions }] });
  if (typeof picked !== "string") return;
  const path = await intoMediaFolderOne(picked);
  remember();
  applyBg({ kind, path });
}

export function saveEditor(): void {
  const title = $<HTMLInputElement>("ed-title").value.trim();
  if (!title) {
    $<HTMLInputElement>("ed-title").focus();
    toast("Give it a title first");
    return;
  }
  if (ed.edView === "reflow") lyricsToDraft();
  const author = $<HTMLInputElement>("ed-author").value.trim();
  const slides: Slide[] = ed.draft.slides.map((s) => {
    const out: Slide = { ...s, text: cleanText(s.text), label: s.label.trim() || "Slide" };
    if (out.style && !Object.keys(out.style).length) delete out.style;
    return out;
  });
  // Keep only the presentation settings that differ from the global theme, so later theme changes still apply.
  const style: Partial<Theme> = {};
  for (const [k, v] of Object.entries(ed.draft.style ?? {})) {
    if (v !== lib.theme[k as keyof Theme]) (style as Record<string, unknown>)[k] = v;
  }
  const styleOrNone = Object.keys(style).length ? style : undefined;
  const wasNew = !ed.editing;
  if (ed.editing) {
    Object.assign(ed.editing, { title, author, slides, bg: ed.draft.bg, style: styleOrNone, presetId: ed.draft.presetId, advance: ed.draft.advance });
  } else {
    const song: Song = { id: uid(), kind: "song", title, author, slides, bg: ed.draft.bg, style: styleOrNone, presetId: ed.draft.presetId, advance: ed.draft.advance };
    lib.songs.push(song);
    ui.librarySel = song.id;
    lib.playlist.push({ id: uid(), songId: song.id });
    ui.selected = lib.playlist.length - 1;
  }
  persist();
  closeEditor();
  const onAir = liveSong();
  if (onAir && live.slide >= onAir.slides.length) live.slide = Math.max(0, onAir.slides.length - 1);
  renderLibrary();
  renderPlaylist();
  renderStack();
  push();
  toast(wasNew ? `Added “${title}” to the playlist` : "Saved");
  document.getElementById(`pres-${ui.selected}`)?.scrollIntoView({ block: "start" });
}

export async function deleteEditing(): Promise<void> {
  if (!ed.editing) return;
  if (await deleteSong(ed.editing)) closeEditor();
}

/** Deletes a presentation from the library and every playlist, after asking. Returns whether it did. */
export async function deleteSong(song: Song): Promise<boolean> {
  return deleteSongs([song], `Delete “${song.title}”? It will also leave the playlist.`);
}

/** Deletes presentations after one question; they leave every playlist too. */
export async function deleteSongs(songs: Song[], question: string): Promise<boolean> {
  if (!songs.length) return true;
  if (!(await ask(question, { title: songs.length === 1 ? "Delete presentation" : "Delete presentations", kind: "warning" }))) return false;
  const ids = new Set(songs.map((s) => s.id));
  const liveId = liveItems()[live.item]?.id;
  lib.songs = lib.songs.filter((s) => !ids.has(s.id));
  // They leave every service, edited in place so `lib.playlist` stays the shown service's list.
  for (const svc of lib.services) {
    const keep = svc.items.filter((p) => !p.songId || !ids.has(p.songId));
    if (keep.length !== svc.items.length) {
      svc.items.splice(0, svc.items.length, ...keep);
      svc.updatedAt = Date.now();
    }
  }
  live.item = liveItems().findIndex((p) => p.id === liveId);
  if (live.item < 0) live.slide = -1;
  ui.selected = Math.min(ui.selected, lib.playlist.length - 1);
  if (ids.has(ui.librarySel)) ui.librarySel = "";
  persist();
  renderLibrary();
  renderPlaylist();
  renderStack();
  push();
  return true;
}

export function editSelected(mode: EdMode = "edit"): void {
  const song = itemSong(ui.selected);
  if (editable(song)) openEditor(song!, undefined, mode);
  else {
    setModeTabs("show");
    toast(song ? "Scripture and media items can't be edited" : "Select a presentation first");
  }
}
