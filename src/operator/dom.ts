import { type Song } from "../shared/types";

// ---------------------------------------------------------------- helpers

export const $ = <T extends HTMLElement>(id: string): T => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`missing #${id}`);
  return el as T;
};

const ESC: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
export const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => ESC[c]);
export const baseName = (p: string): string => p.split(/[\\/]/).pop() ?? p;

export function delegate(root: HTMLElement, type: string, handler: (act: string, el: HTMLElement, ev: Event) => void): void {
  root.addEventListener(type, (ev) => {
    const el = (ev.target as HTMLElement).closest<HTMLElement>("[data-act]");
    if (el && root.contains(el)) handler(el.dataset.act!, el, ev);
  });
}

export const IMAGE_EXT = ["png", "jpg", "jpeg", "webp", "gif", "bmp"];
export const VIDEO_EXT = ["mp4", "webm", "mov", "m4v"];
export const AUDIO_EXT = ["mp3", "m4a", "aac", "wav", "flac", "ogg"];
export const PPTX_EXT = ["pptx", "ppt"];
export const TEXT_EXT = ["txt", "md", "text"];
export const extOf = (p: string): string => (p.split(".").pop() ?? "").toLowerCase();
export const fileTitle = (path: string): string => baseName(path).replace(/\.[^.]+$/, "");
export const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? "" : "s"}`;

/** Group tag colours (muted system hues) for slide captions. */
const TAGS: [RegExp, string][] = [
  [/chorus|refrain/i, "#a3324d"],
  [/verse/i, "#2c5aa0"],
  [/bridge/i, "#9a6b1f"],
  [/pre/i, "#6a4ea3"],
];
export function tagColor(label: string, kind: Song["kind"]): string {
  if (kind === "scripture") return "#2d7a5a";
  for (const [re, color] of TAGS) if (re.test(label)) return color;
  return "rgba(255,255,255,0.16)";
}

export const SVG = {
  up: '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 15 6-6 6 6"/></svg>',
  down: '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>',
  x: '<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>',
  plus: '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>',
  pencil: '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16z"/></svg>',
};

/** A short confirmation that fades by itself, so actions give feedback without a dialog. */
let toastEl: HTMLElement | null = null;
let toastTimer = 0;
export function toast(text: string): void {
  if (!toastEl) {
    toastEl = document.createElement("div");
    toastEl.className = "toast";
    toastEl.setAttribute("role", "status");
    document.body.appendChild(toastEl);
  }
  toastEl.textContent = text;
  toastEl.classList.add("show");
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => toastEl?.classList.remove("show"), 2200);
}

/** Wires this module's controls. Called once from main.ts, in the original order. */
export function initDom(): void {

  if (!/Mac/i.test(navigator.userAgent)) document.body.classList.add("not-mac");
}
