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

/** Group tag colours (calm low-chroma studio hues) for slide captions and Reflow strips. */
const TAGS: [RegExp, string][] = [
  [/chorus|refrain/i, "#8a4656"],
  [/verse/i, "#3f6387"],
  [/bridge/i, "#856a41"],
  [/pre/i, "#615282"],
];
export function tagColor(label: string, kind: Song["kind"]): string {
  if (kind === "scripture") return "#3e735f";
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
export function toast(text: string, ms = 2200): void {
  if (!toastEl) {
    toastEl = document.createElement("div");
    toastEl.className = "toast";
    toastEl.setAttribute("role", "status");
    document.body.appendChild(toastEl);
  }
  toastEl.textContent = text;
  toastEl.classList.add("show");
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => toastEl?.classList.remove("show"), ms);
}

/** One entry of a pull-down menu, or "sep" for a dividing line. A disabled entry is shown greyed out. */
export type MenuItem = { label: string; run: () => void; danger?: boolean; disabled?: boolean } | "sep";

let menuEl: HTMLElement | null = null;
let menuAnchor: HTMLElement | null = null;

export function closeMenu(): void {
  menuEl?.remove();
  menuEl = null;
  menuAnchor = null;
}

function buildMenu(items: MenuItem[]): HTMLElement {
  const m = document.createElement("div");
  m.className = "pop-menu";
  m.setAttribute("role", "menu");
  for (const it of items) {
    if (it === "sep") {
      const s = document.createElement("div");
      s.className = "pm-sep";
      s.setAttribute("role", "separator");
      m.append(s);
      continue;
    }
    const b = document.createElement("button");
    b.type = "button";
    b.setAttribute("role", "menuitem");
    b.textContent = it.label;
    b.disabled = !!it.disabled;
    b.classList.toggle("danger", !!it.danger);
    b.addEventListener("click", () => {
      closeMenu();
      it.run();
    });
    m.append(b);
  }
  document.body.append(m);
  return m;
}

/** A small pull-down under a toolbar button (Start Stream / Stream Settings…). Clicking the button again closes it. */
export function popMenu(anchor: HTMLElement, items: MenuItem[]): void {
  const again = menuAnchor === anchor;
  closeMenu();
  if (again) return;
  const m = buildMenu(items);
  const r = (anchor.querySelector(".tbb-ic") ?? anchor).getBoundingClientRect();
  m.style.left = `${Math.max(8, Math.min(r.left, window.innerWidth - m.offsetWidth - 8))}px`;
  m.style.top = `${r.bottom + 6}px`;
  menuEl = m;
  menuAnchor = anchor;
  m.querySelector("button")?.focus();
}

/** A right-click menu at the pointer, kept inside the window. `anchor` is what was clicked (focus returns there). */
export function popMenuAt(x: number, y: number, items: MenuItem[], anchor: HTMLElement | null = null): void {
  closeMenu();
  const m = buildMenu(items);
  m.style.left = `${Math.max(8, Math.min(x, window.innerWidth - m.offsetWidth - 8))}px`;
  m.style.top = `${Math.max(8, Math.min(y, window.innerHeight - m.offsetHeight - 8))}px`;
  menuEl = m;
  menuAnchor = anchor;
  m.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
}

/** Wires this module's controls. Called once from main.ts, in the original order. */
export function initDom(): void {
  // Pull-down menus close on a click elsewhere or Escape; arrow keys move between entries.
  document.addEventListener("pointerdown", (e) => {
    const t = e.target as Node;
    if (menuEl && !menuEl.contains(t) && !menuAnchor?.contains(t)) closeMenu();
  });
  // Capture phase, so Escape here doesn't also clear the screen (the show's own shortcuts).
  window.addEventListener(
    "keydown",
    (e) => {
      if (!menuEl) return;
      e.stopPropagation();
      if (e.key === "Escape") {
        const a = menuAnchor;
        closeMenu();
        a?.focus();
        e.preventDefault();
      } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        const all = [...menuEl.querySelectorAll<HTMLButtonElement>("button:not(:disabled)")];
        const i = all.indexOf(document.activeElement as HTMLButtonElement);
        all[(i + (e.key === "ArrowDown" ? 1 : all.length - 1)) % all.length]?.focus();
        e.preventDefault();
      }
    },
    true,
  );
  window.addEventListener("blur", closeMenu);

  if (!/Mac/i.test(navigator.userAgent)) document.body.classList.add("not-mac");
}
