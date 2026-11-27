import { type Bible, type Ref, BUNDLED, loadBible, listBibles, importBible, parseRef, refVerses, refLabel, searchBible, buildScriptureSong } from "../shared/bible";
import { open } from "@tauri-apps/plugin-dialog";
import { $, esc, toast, plural, delegate } from "./dom";
import { readBytes, reportError } from "./import";
import { setBin } from "./tabs";
import { lib } from "./state";
import { addToPlaylist } from "./playlist";
import { goLive } from "./navigation";

// ---------------------------------------------------------------- library: scripture

let bible: Bible | null = null;
let pendingRef: Ref | null = null;
export const scInput = $<HTMLInputElement>("sc-input");
const scPer = $<HTMLSelectElement>("sc-per");

const scBible = $<HTMLSelectElement>("sc-bible");
const BIBLE_KEY = "stagecast.bible";
/** The chosen translation is a per-computer preference, so it lives in localStorage, not the library. */
let bibleAbbr = BUNDLED;

export const SCRIPTURE_HINT = `<div class="empty">Type a reference such as <b>John 3:16</b>, <b>Psalm 23</b> or <b>1 Cor 13:4-7</b>, or search for words. Works offline; choose the translation on the right. Add more with File ▸ Import ▸ Bible Translation…</div>`;

async function ensureBible(): Promise<Bible | null> {
  if (bible) return bible;
  const abbr = bibleAbbr;
  try {
    const loaded = await loadBible(abbr);
    if (abbr === bibleAbbr) bible = loaded; // ignore a load the user switched away from
  } catch (err) {
    $("sc-results").innerHTML = `<div class="empty">Could not load the Bible data: ${esc(String(err))}</div>`;
  }
  return bible;
}

/** The translation in use, loading it first if needed (Spoken Scripture checks references against it). */
export const currentBible = (): Promise<Bible | null> => ensureBible();

/** Fills the translation picker; falls back to the bundled translation if the saved one is gone. */
export async function renderBibleSelect(): Promise<void> {
  let names = [BUNDLED];
  try {
    names = await listBibles();
  } catch (err) {
    console.error("could not list Bible translations", err);
  }
  if (!names.includes(bibleAbbr)) bibleAbbr = BUNDLED;
  scBible.innerHTML = names.map((n) => `<option value="${esc(n)}"${n === bibleAbbr ? " selected" : ""}>${esc(n)}</option>`).join("");
}

function setBible(abbr: string): void {
  bibleAbbr = abbr;
  bible = null;
  try {
    localStorage.setItem(BIBLE_KEY, abbr);
  } catch {
    /* remembered for this session only */
  }
  void updateScripture();
}

export async function importBibleFile(): Promise<void> {
  const picked = await open({ multiple: false, filters: [{ name: "Bible", extensions: ["json"] }] });
  if (typeof picked !== "string") return;
  try {
    const abbr = await importBible(new TextDecoder().decode(await readBytes(picked)));
    await renderBibleSelect();
    scBible.value = abbr;
    setBible(abbr);
    setBin("scripture");
    toast(`Added ${abbr}`);
  } catch (err) {
    reportError("Could not import the Bible.", err);
  }
}

async function updateScripture(): Promise<void> {
  const q = scInput.value.trim();
  const host = $("sc-results");
  pendingRef = null;
  $("sc-actions").hidden = true;
  if (!q) {
    host.innerHTML = SCRIPTURE_HINT;
    return;
  }
  const b = await ensureBible();
  if (!b || scInput.value.trim() !== q) return; // failed, or the user kept typing
  const ref = parseRef(b, q);
  if (ref) {
    pendingRef = ref;
    const verses = refVerses(ref);
    host.innerHTML = `<div class="verse-list">
      <div class="verse-head">${esc(refLabel(ref))} <span class="faint">· ${esc(b.abbr)} · ${plural(verses.length, "verse")}</span></div>
      ${verses.map((v) => `<div class="verse"><span class="n">${v.n}</span><span>${esc(v.text)}</span></div>`).join("")}
    </div>`;
    $("sc-actions").hidden = false;
    return;
  }
  const hits = searchBible(b, q);
  host.innerHTML = hits.length
    ? `<div class="verse-list">${hits.map((h) => `<button class="hit" data-act="hit" data-ref="${esc(h.ref)}"><b>${esc(h.ref)}</b>${esc(h.text)}</button>`).join("")}</div>`
    : `<div class="empty">${/\d/.test(q) ? "Couldn't find that passage. Check the book, chapter and verse." : `No matches for “${esc(q)}”.`}</div>`;
}

function addScripture(goLiveNow: boolean): void {
  if (!pendingRef || !bible) return;
  const song = buildScriptureSong(bible, pendingRef, Number(scPer.value) || 1);
  lib.songs.push(song);
  const index = addToPlaylist(song.id);
  if (goLiveNow) goLive(index, 0);
  else toast(`Added ${song.title} to the playlist`);
}

/** Shows a passage (a search hit's reference), then adds it to the playlist and maybe puts it live. */
export async function addPassage(ref: string, goLiveNow: boolean): Promise<void> {
  scInput.value = ref;
  await updateScripture();
  addScripture(goLiveNow);
}

/** The passage on show, as plain text with its reference, or "" when none is. */
export function passageText(): string {
  if (!pendingRef) return "";
  return `${refVerses(pendingRef).map((v) => `${v.n} ${v.text}`).join("\n")}\n${refLabel(pendingRef)}${bible ? ` ${bible.abbr}` : ""}`;
}

/** Whether a passage is on show (so it can be added). */
export const hasPassage = (): boolean => !!pendingRef;

/** Adds the passage on show to the playlist, and maybe puts it live. */
export const addShownPassage = (goLiveNow: boolean): void => addScripture(goLiveNow);

let scTimer = 0;

/** Wires this module's controls. Called once from main.ts, in the original order. */
export function initScripture(): void {

  try {
    bibleAbbr = localStorage.getItem(BIBLE_KEY) ?? BUNDLED;
  } catch {
    /* keep the bundled translation */
  }
  scBible.addEventListener("change", () => setBible(scBible.value));
  scInput.addEventListener("input", () => {
    window.clearTimeout(scTimer);
    scTimer = window.setTimeout(() => void updateScripture(), 160);
  });
  scInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && pendingRef) addScripture(!e.shiftKey);
  });
  delegate($("sc-results"), "click", (act, el) => {
    if (act === "hit") {
      scInput.value = el.dataset.ref ?? "";
      void updateScripture();
    }
  });
  $("sc-add").addEventListener("click", () => addScripture(false));
  $("sc-live").addEventListener("click", () => addScripture(true));
}
