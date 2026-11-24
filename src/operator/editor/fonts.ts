import { cssFont } from "../../shared/render";
import { DEFAULT_BG } from "../../shared/types";
import { invoke } from "@tauri-apps/api/core";
import { fontSearch, targetTheme, curSlide, ed, MAIN, setPressed, scopeSlides } from "./editor";
import { $, esc, baseName } from "../dom";
import { remember } from "./undo";
import { applyStyle } from "./split";
import { renderPresets } from "./presets";

// ---- font picker: the fonts installed on this computer, each shown in its own face

const FALLBACK_FONTS = ["Arial", "Arial Black", "Avenir Next", "Bahnschrift", "Baskerville", "Calibri", "Didot", "Futura", "Georgia", "Gill Sans", "Helvetica Neue", "Impact", "Menlo", "Optima", "Palatino", "Segoe UI", "Times New Roman", "Trebuchet MS", "Verdana"];
let fontList: string[] = [];
export let fontMatches: string[] = [];
/** State other modules change; a module-level `let` can't be reassigned from outside. */
export const fp = {
  fontActive: 0,
};
/** The family a font setting starts with, without quotes ("Segoe UI, Arial" → "Segoe UI"). */
const displayFont = (font: string): string => font.split(",")[0].trim().replace(/^["']|["']$/g, "");

export async function loadFonts(): Promise<void> {
  try {
    const names = await invoke<string[]>("list_fonts");
    fontList = Array.isArray(names) ? names : [];
  } catch {
    fontList = [];
  }
  if (!fontList.length) fontList = FALLBACK_FONTS;
}

export function renderFontList(): void {
  const q = fontSearch.value.trim().toLowerCase();
  const current = displayFont(targetTheme().font);
  fontMatches = fontList.filter((n) => !q || n.toLowerCase().includes(q));
  fp.fontActive = Math.min(fp.fontActive, Math.max(0, fontMatches.length - 1));
  $("font-list").innerHTML = fontMatches.length
    ? fontMatches
        .slice(0, 800)
        .map((n, i) => `<li role="option" data-font="${esc(n)}" aria-selected="${n === current}" class="${i === fp.fontActive ? "act" : ""}" style="font-family:${esc(cssFont(n))}">${esc(n)}</li>`)
        .join("")
    : `<li class="empty">No fonts match</li>`;
}

export function openFontPop(): void {
  $("font-pop").hidden = false;
  $("ed-font-btn").setAttribute("aria-expanded", "true");
  fontSearch.value = "";
  fp.fontActive = Math.max(0, fontList.indexOf(displayFont(targetTheme().font)));
  renderFontList();
  fontSearch.focus();
  $("font-list").querySelector(".act")?.scrollIntoView({ block: "center" });
}

export function closeFontPop(): void {
  $("font-pop").hidden = true;
  $("ed-font-btn").setAttribute("aria-expanded", "false");
}

export function chooseFont(name: string): void {
  closeFontPop();
  remember();
  applyStyle({ font: name });
}

/** Shows the formatting that applies at the chosen scope: this slide's, or the whole presentation's. */
export function renderFormat(): void {
  const sl = curSlide();
  const isMain = ed.selBox === MAIN;
  const t = targetTheme();
  $("box-label").textContent = isMain ? "Slide Text" : "Text Box";
  $("bx-reset").hidden = !isMain || !sl?.frame;
  $("bx-del").hidden = isMain;
  $("ed-scope").hidden = !isMain;
  setPressed("#editor-view [data-scope]", (b) => b.dataset.scope === ed.scope);
  const many = scopeSlides().length;
  $("ed-scope-slide").textContent = many > 1 ? `${many} Slides` : "This Slide";
  $("ed-font-name").textContent = displayFont(t.font);
  $("ed-font-name").style.fontFamily = cssFont(t.font);
  const size = $<HTMLInputElement>("ed-size");
  if (document.activeElement !== size) size.value = String(t.size);
  $<HTMLInputElement>("ed-color").value = t.color;
  $<HTMLInputElement>("ed-shadow").checked = t.shadow;
  const outline = $<HTMLInputElement>("ed-outline");
  if (document.activeElement !== outline) outline.value = String(t.outline);
  $<HTMLInputElement>("ed-outline-color").value = t.outlineColor;
  $<HTMLInputElement>("ed-lh").value = String(t.lineHeight);
  $("ed-lh-val").textContent = `${t.lineHeight.toFixed(2)}×`;
  $<HTMLInputElement>("ed-tr").value = String(t.tracking);
  $("ed-tr-val").textContent = t.tracking === 0 ? "Normal" : `${t.tracking > 0 ? "+" : ""}${t.tracking.toFixed(3)} em`;
  $("ed-bold").setAttribute("aria-selected", String(t.bold));
  $("ed-italic").setAttribute("aria-selected", String(t.italic));
  $("ed-upper").setAttribute("aria-selected", String(t.upper));
  setPressed("#editor-view [data-align]", (b) => b.dataset.align === t.align);
  setPressed("#editor-view [data-valign]", (b) => b.dataset.valign === t.valign);

  const bg = ed.scope === "slide" ? (sl?.bg ?? ed.draft.bg ?? DEFAULT_BG) : (ed.draft.bg ?? DEFAULT_BG);
  if (bg.kind === "color") $<HTMLInputElement>("ed-bg-color").value = bg.value;
  $("ed-bg-label").textContent =
    bg.kind === "color" ? "" : bg.kind === "transparent" ? "Transparent" : `${bg.kind === "image" ? "Image" : "Video"}: ${baseName(bg.path)}`;
  $("ed-bg-none").setAttribute("aria-pressed", String(bg.kind === "transparent"));
  const audio = sl?.audio;
  $("ed-audio-label").textContent = audio ? audio.name : "None";
  $("ed-audio-pick").textContent = audio ? "Change…" : "Choose…";
  $<HTMLButtonElement>("ed-audio-clear").disabled = !audio;
  $<HTMLInputElement>("ed-audio-fade").checked = !!audio?.fadeMusic;
  $<HTMLInputElement>("ed-audio-fade").disabled = !audio;
  $<HTMLInputElement>("ed-audio-loop").checked = !!audio?.loop;
  $<HTMLInputElement>("ed-audio-loop").disabled = !audio;
  const adv = ed.draft.advance;
  $<HTMLInputElement>("ed-adv-s").value = adv ? String(adv.seconds) : "";
  $<HTMLInputElement>("ed-adv-loop").checked = adv?.loop ?? true;
  const overridden = scopeSlides().some((s) => s.bg || s.presetId || (s.style && Object.keys(s.style).length));
  $("ed-reset").hidden = !isMain || ed.scope !== "slide" || !sl || !overridden;
  renderPresets();
}
