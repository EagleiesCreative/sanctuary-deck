import { drawsMedia, type Behind, type OutputLayer } from "./outputs";
import { EASING_CSS, isTransitionKind, keyframes, TRANSITION_KINDS, type TransitionKind } from "./transitions";
import { convertFileSrc } from "@tauri-apps/api/core";
import { applyLook, mountShape } from "./objects";
import { isLive, openLive } from "./live";
import "./render.css";
import { DEFAULT_BG, DEFAULT_THEME, type Background, type BoxFrame, type Frame, type MediaClock, type Role, type StageLayout, type Theme, type TimerState, STAGE_LAYOUTS } from "./types";

export interface Renderer {
  update(frame: Frame): void;
  destroy(): void;
  /** Stage outputs only: switches the layout in place. */
  setLayout?(layout: StageLayout): void;
}

export function fmtTimer(ms: number): string {
  const neg = ms < 0;
  const total = Math.floor(Math.abs(ms) / 1000);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${neg ? "-" : ""}${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export function timerRemaining(t: TimerState, now = Date.now()): number {
  return t.running ? t.endsAt - now : t.remainingMs;
}

/** CSS `align-items` for each vertical placement of the text block. */
export const VALIGN: Record<Theme["valign"], string> = { top: "flex-start", middle: "center", bottom: "flex-end" };

/** Shrinks `inner`'s font until it fits inside `box`, starting from `maxVh`. */
export function fit(box: HTMLElement, inner: HTMLElement, maxVh: number): void {
  let size = maxVh;
  inner.style.fontSize = `${size}cqh`;
  while (inner.offsetHeight > box.clientHeight && size > 2) {
    size -= 0.5;
    inner.style.fontSize = `${size}cqh`;
  }
}

/** A font setting as CSS: a stack is used as-is, a single family name is quoted so any name works. */
export function cssFont(font: string): string {
  return font.includes(",") ? font : `"${font.replace(/"/g, "")}", system-ui, sans-serif`;
}

/** Positions an element by a frame in % of its container; no frame restores the stylesheet's margins. */
export function placeFrame(el: HTMLElement, fr: BoxFrame | undefined): void {
  el.style.inset = fr ? "auto" : "";
  el.style.left = fr ? `${fr.x}%` : "";
  el.style.top = fr ? `${fr.y}%` : "";
  el.style.width = fr ? `${fr.w}%` : "";
  el.style.height = fr ? `${fr.h}%` : "";
}

export function applyTheme(el: HTMLElement, theme: Theme): void {
  el.style.fontFamily = cssFont(theme.font);
  el.style.color = theme.color;
  el.style.textAlign = theme.align;
  el.style.fontWeight = theme.bold ? "700" : "400";
  el.style.fontStyle = theme.italic ? "italic" : "normal";
  el.style.textTransform = theme.upper ? "uppercase" : "none";
  el.style.lineHeight = String(theme.lineHeight ?? 1.18);
  el.style.letterSpacing = `${theme.tracking ?? 0}em`;
  const outline = theme.outline ?? 0;
  el.style.setProperty("-webkit-text-stroke", outline > 0 ? `${outline}cqh ${theme.outlineColor ?? "#000"}` : "0");
  el.style.setProperty("paint-order", "stroke fill");
  el.style.textShadow = theme.shadow ? "0 0.4cqh 1.2cqh rgba(0,0,0,0.85)" : "none";
}

function div(cls: string, parent?: HTMLElement): HTMLDivElement {
  const el = document.createElement("div");
  el.className = cls;
  parent?.appendChild(el);
  return el;
}

/** Small speed changes pull a video back into step; past this many seconds it jumps instead. */
const VIDEO_JUMP_S = 0.5;

/** Where a video on `c`'s clock should be, in seconds; `null` until the clock or length is known. */
export function clockPosition(c: MediaClock, dur: number, now = Date.now()): number | null {
  if (!Number.isFinite(dur) || dur <= 0) return null;
  if (c.pausedAt !== undefined) return Math.min(Math.max(0, c.pausedAt), dur);
  if (c.start === undefined) return null;
  const t = (now - c.start) / 1000;
  return c.loop ? ((t % dur) + dur) % dur : Math.min(Math.max(0, t), dur);
}

/** Every clocked video on the page; each `update` nudges them at once so a pause or seek shows straight away. */
const clocked = new Set<() => void>();
function syncClocked(): void {
  for (const sync of clocked) sync();
}

/** Keeps a video on a shared clock (see MediaClock), checked four times a second until it leaves the page. */
export function followClock(v: HTMLVideoElement, clock: () => MediaClock | undefined): void {
  const sync = () => {
    if (!v.isConnected && v.readyState > 0) {
      clocked.delete(sync);
      window.clearInterval(timer);
      return;
    }
    const c = clock();
    if (!c) return;
    v.loop = !!c.loop;
    const target = clockPosition(c, v.duration);
    if (target === null) return;
    if (c.pausedAt !== undefined) {
      if (!v.paused) v.pause();
      if (Math.abs(v.currentTime - target) > 0.05) v.currentTime = target;
      return;
    }
    if (!c.loop && target >= v.duration) {
      if (!v.paused) v.pause();
      return;
    }
    if (v.paused) void v.play().catch(() => undefined);
    let diff = target - v.currentTime;
    if (c.loop) {
      if (diff > v.duration / 2) diff -= v.duration;
      if (diff < -v.duration / 2) diff += v.duration;
    }
    if (Math.abs(diff) > VIDEO_JUMP_S) {
      v.currentTime = target;
      v.playbackRate = 1;
    } else if (Math.abs(diff) > 0.04) {
      v.playbackRate = 1 + Math.max(-0.1, Math.min(0.1, diff * 0.5));
    } else v.playbackRate = 1;
  };
  clocked.add(sync);
  v.addEventListener("loadedmetadata", sync);
  const timer = window.setInterval(sync, 250);
}

/** Resolves when `p` settles or after `ms`, whichever is first (a missing file must not hold up the show). */
function within(p: Promise<unknown>, ms: number): Promise<void> {
  return Promise.race([p.then(() => undefined, () => undefined), new Promise<void>((r) => window.setTimeout(r, ms))]);
}

function layerStyle(el: HTMLElement): void {
  el.classList.add("sc-layer");
  Object.assign(el.style, { position: "absolute", inset: "0", width: "100%", height: "100%", objectFit: "cover" });
}

/** Plays one side of a transition on `el`; the animation is made to finish even if the window is hidden. */
function play(el: HTMLElement, kind: TransitionKind, side: "prev" | "next", solid: boolean, ms: number): void {
  if (typeof el.animate !== "function") return;
  const a = el.animate(keyframes(kind, side, solid, el.parentElement?.offsetHeight || 1080), { duration: ms, easing: EASING_CSS, fill: "both" });
  // A hidden or covered output window may not run animations; a timer still lands it on its end.
  window.setTimeout(() => {
    try {
      a.finish();
    } catch {
      /* already cancelled */
    }
  }, ms + 30);
}

/**
 * Puts `el` on top of `host`'s layers and brings it in with the transition once `ready` (so a video
 * never flashes black while it loads); the layers under it go once it's fully in. `null` takes the
 * current layers away.
 */
function swapLayer(host: HTMLElement, el: HTMLElement | null, ready: Promise<void>, ms: number, kind: TransitionKind): void {
  const old = [...host.children].filter((c): c is HTMLElement => c instanceof HTMLElement);
  const animated = ms > 0 && kind !== "cut";
  if (!el) {
    if (animated) old.forEach((o) => play(o, kind, "prev", false, ms));
    window.setTimeout(() => old.forEach((o) => o.remove()), animated ? ms + 30 : 0);
    return;
  }
  layerStyle(el);
  el.style.opacity = "0";
  host.appendChild(el);
  void ready.then(() => {
    if (!el.isConnected) return;
    el.style.opacity = "";
    if (animated) {
      play(el, kind, "next", true, ms);
      old.forEach((o) => play(o, kind, "prev", true, ms));
    }
    window.setTimeout(() => old.forEach((o) => o.remove()), animated ? ms + 30 : 0);
  });
}

export interface MountOptions {
  /** Keeps a video on a shared clock; without one it simply loops from the start. */
  clock?: () => MediaClock | undefined;
  /** Transition length from what was there; 0 = cut (still waiting for a video's first frame). */
  fadeMs?: number;
  /** How the new picture comes in; default fade. */
  kind?: TransitionKind;
}

export function mountBackground(host: HTMLElement, bg: Background, opts: MountOptions = {}): void {
  const fadeMs = opts.fadeMs ?? 0;
  const kind = opts.kind ?? "fade";
  host.style.background = "transparent";
  if (bg.kind === "transparent") {
    // Whatever sits behind shows through: the media layer, black on an output, a checkerboard on a tile.
    swapLayer(host, null, Promise.resolve(), fadeMs, kind);
    return;
  }
  if (bg.kind === "color") {
    const el = document.createElement("div");
    el.style.background = bg.value;
    swapLayer(host, el, Promise.resolve(), fadeMs, kind);
    return;
  }
  if (bg.kind === "image") {
    const img = document.createElement("img");
    img.style.background = "#000";
    img.src = convertFileSrc(bg.path);
    // A file that isn't on this computer shows nothing (not a broken-picture icon).
    img.addEventListener("error", () => img.remove(), { once: true });
    swapLayer(host, img, within(img.decode(), 2000), fadeMs, kind);
    return;
  }
  const v = document.createElement("video");
  v.style.background = "#000";
  v.src = convertFileSrc(bg.path);
  v.loop = true;
  v.muted = true;
  v.playsInline = true;
  v.preload = "auto";
  if (opts.clock) followClock(v, opts.clock);
  const firstFrame = new Promise<void>((r) => v.addEventListener("playing", () => r(), { once: true }));
  v.addEventListener("error", () => v.remove(), { once: true });
  void v.play().catch(() => undefined);
  swapLayer(host, v, within(firstFrame, 2500), fadeMs, kind);
}

/** Solid backgrounds for the key outputs: vMix keys out black (Luma Key) or a colour (Colour Key). */
export const KEY_GREEN = "#00b140";
/** localStorage key for the colour behind "Key (colour)" and "Stream"; set in Preferences ▸ Displays. */
export const KEY_COLOR_STORAGE = "stagecast.keyColor";

export function savedKeyColor(): string {
  try {
    const c = localStorage.getItem(KEY_COLOR_STORAGE);
    if (c && /^#[0-9a-f]{6}$/i.test(c)) return c;
  } catch {
    /* storage unavailable */
  }
  return KEY_GREEN;
}

/** localStorage key for the transition length in ms (the Clear section, or Preferences ▸ Displays). */
export const TRANSITION_STORAGE = "stagecast.transition";
export const TRANSITION_DEFAULT = 500;
/** Longest transition that can be typed in, in ms. */
export const TRANSITION_MAX = 10000;
/** localStorage key for the kind of transition (fade, push, wipe…); see TRANSITION_KINDS. */
export const TRANSITION_KIND_STORAGE = "stagecast.transitionKind";

export function savedTransition(): number {
  try {
    const raw = localStorage.getItem(TRANSITION_STORAGE);
    const ms = raw === null ? TRANSITION_DEFAULT : Number(raw);
    return Number.isFinite(ms) && ms >= 0 && ms <= TRANSITION_MAX ? Math.round(ms) : TRANSITION_DEFAULT;
  } catch {
    return TRANSITION_DEFAULT;
  }
}

export function savedTransitionKind(): TransitionKind {
  try {
    const raw = localStorage.getItem(TRANSITION_KIND_STORAGE);
    if (isTransitionKind(raw)) return raw;
    // Before there were kinds, a length of 0 meant "cut".
    return localStorage.getItem(TRANSITION_STORAGE) === "0" ? "cut" : "fade";
  } catch {
    return "fade";
  }
}

/** Saves the transition; either part may be left out. Returns false when storage isn't available. */
export function saveTransition(t: { kind?: TransitionKind; ms?: number }): boolean {
  try {
    if (t.kind) localStorage.setItem(TRANSITION_KIND_STORAGE, t.kind);
    if (t.ms !== undefined) localStorage.setItem(TRANSITION_STORAGE, String(Math.round(Math.min(TRANSITION_MAX, Math.max(0, t.ms)))));
    return true;
  } catch {
    return false;
  }
}

/**
 * Fills a transition picker (a kind list and a length in seconds) and keeps it saved and current.
 * Used in the operator's Clear section and in Preferences; both write the same setting.
 */
export function bindTransitionPicker(kindSel: HTMLSelectElement, secs: HTMLInputElement): void {
  const groups = new Map<string, HTMLOptGroupElement>();
  for (const t of TRANSITION_KINDS) {
    let g = groups.get(t.group);
    if (!g) {
      g = document.createElement("optgroup");
      g.label = t.group;
      groups.set(t.group, g);
      kindSel.appendChild(g);
    }
    g.appendChild(new Option(t.name, t.kind));
  }
  Object.assign(secs, { type: "number", min: "0", max: String(TRANSITION_MAX / 1000), step: "0.05" });
  const show = (): void => {
    const kind = savedTransitionKind();
    kindSel.value = kind;
    if (document.activeElement !== secs) secs.value = String(savedTransition() / 1000);
    secs.disabled = kind === "cut";
  };
  show();
  kindSel.addEventListener("change", () => {
    const kind = isTransitionKind(kindSel.value) ? kindSel.value : "fade";
    // Picking a moving transition with a length of 0 would look like a cut.
    saveTransition({ kind, ms: kind !== "cut" && savedTransition() === 0 ? TRANSITION_DEFAULT : undefined });
    show();
  });
  secs.addEventListener("change", () => {
    // Something the field can't read as a number (it shows as empty) leaves the length as it was.
    const n = secs.value.trim() === "" ? NaN : Number(secs.value.replace(",", "."));
    if (Number.isFinite(n)) saveTransition({ ms: n * 1000 });
    secs.value = String(savedTransition() / 1000);
  });
  window.addEventListener("storage", (e) => (e.key === TRANSITION_STORAGE || e.key === TRANSITION_KIND_STORAGE) && show());
  window.addEventListener("focus", show);
}

/** localStorage key for the stage display layout; set in Preferences ▸ Displays. */
export const STAGE_LAYOUT_STORAGE = "stagecast.stageLayout";

export function savedStageLayout(): StageLayout {
  try {
    const l = localStorage.getItem(STAGE_LAYOUT_STORAGE);
    if (STAGE_LAYOUTS.some((s) => s.id === l)) return l as StageLayout;
  } catch {
    /* storage unavailable */
  }
  return "lyrics-next";
}

/** Largest lyric size on the stage display for each layout (% of height); the text shrinks to fit below it. */
const STAGE_MAX: Record<StageLayout, number> = { "lyrics-next": 12, lyrics: 16, "next-large": 6, "clock-timer": 12 };

/** Sets the key colour for this window; key and stream outputs read it through a CSS variable. */
export function applyKeyColor(color: string): void {
  document.documentElement.style.setProperty("--sc-key", color);
}

/** Which layers a "show" output draws, and what fills the picture behind them (see shared/outputs.ts). */
export interface ShowOptions {
  layers: Record<OutputLayer, boolean>;
  behind: Behind;
  screenColor?: string;
}

/** The audience screen: everything but the lower third, on black. */
export const AUDIENCE_SHOW: ShowOptions = {
  layers: { media: true, input: true, background: true, text: true, overlays: true, lowerThird: false, countdown: true },
  behind: "black",
};

const showOnly = (layers: OutputLayer[], behind: Behind): ShowOptions => ({
  layers: { media: false, input: false, background: false, text: false, overlays: false, lowerThird: false, countdown: false, ...Object.fromEntries(layers.map((l) => [l, true])) },
  behind,
});

/**
 * A "show" output: the chosen layers, bottom to top media, the slide's background, its text, logos,
 * the lower third and a countdown. Behind them black, the key colour or nothing (NDI). On anything
 * but black, Blackout empties the picture instead of covering it (black would punch a hole in a key).
 */
function audience(root: HTMLElement, show: ShowOptions = AUDIENCE_SHOW): Renderer {
  const L = show.layers;
  const keyed = show.behind !== "black";
  root.style.background =
    show.behind === "key" ? `var(--sc-key, ${KEY_GREEN})` : show.behind === "transparent" ? "transparent" : (show.screenColor ?? "");
  const mediaEl = L.media || L.input ? div("sc-media", root) : null;
  const bgEl = div("sc-bg", root);
  const slideEl = div("sc-slide", root);
  if (!L.text) slideEl.style.display = "none";
  // Objects under the main text, the main text, then the objects above it.
  const under = div("sc-boxes", slideEl);
  const textBox = div("sc-text", slideEl);
  const inner = div("sc-text-inner", textBox);
  const extras = div("sc-boxes", slideEl);
  const footer = div("sc-footer", slideEl);
  const overlays = L.overlays ? div("sc-overlays", root) : null;
  let overlayKey = "";
  const lt = L.lowerThird ? div("sc-lt", root) : null;
  const ltMain = lt ? div("sc-lt-main", lt) : null;
  const ltSub = lt ? div("sc-lt-sub", lt) : null;
  const badge = L.countdown ? div("sc-countdown", root) : null;
  const blackout = div("sc-blackout", root);
  // Kept for the code below, which predates layer choices: "no slide background on this output".
  const keyColor = !L.background;
  let bgKey = "";
  let mediaKey = "";
  let releaseCamera: (() => void) | null = null;
  let slideKey = "";
  let last: Frame | null = null;
  const bgClock = (): MediaClock | undefined => (last?.bgStart === undefined ? undefined : { start: last.bgStart, loop: true });
  const mediaClock = (): MediaClock | undefined => last?.media ?? undefined;
  let extraRefs: { box: HTMLElement; inner: HTMLElement; size: number }[] = [];

  const tickBadge = () => {
    if (!badge) return;
    const t = last?.audienceTimer;
    badge.classList.toggle("on", !!t && !last?.blackout);
    if (!t) return;
    const rem = timerRemaining(t);
    badge.textContent = `${t.name} · ${fmtTimer(Math.max(0, rem))}`;
  };
  const badgeInterval = badge ? window.setInterval(tickBadge, 250) : 0;

  const onResize = () => {
    if (!last) return;
    fit(textBox, inner, last.theme.size);
    for (const r of extraRefs) fit(r.box, r.inner, r.size);
  };
  window.addEventListener("resize", onResize);

  return {
    update(f) {
      last = f;
      const kind = f.transition ?? "fade";
      const fadeMs = kind === "cut" ? 0 : (f.transitionMs ?? 0);
      root.style.setProperty("--sc-fade", `${fadeMs}ms`);
      // Key outputs never show slide backgrounds or media (or play videos): the key colour must stay solid.
      const key = JSON.stringify(f.bg);
      if (!keyColor && key !== bgKey) {
        bgKey = key;
        mountBackground(bgEl, f.bg, { clock: bgClock, fadeMs, kind });
      }
      // Pictures and videos draw on Media, video inputs on Video Input; an output without that layer shows nothing there.
      const shown = f.media && drawsMedia(L, f.media) ? f.media : null;
      const mKey = shown ? `${shown.kind}:${shown.path}` : "";
      if (mediaEl && mKey !== mediaKey) {
        mediaKey = mKey;
        // A live input that goes off is closed once the transition has finished with its picture.
        const old = releaseCamera;
        releaseCamera = null;
        if (old) window.setTimeout(old, fadeMs + 100);
        if (isLive(shown)) {
          const cam = openLive(shown);
          releaseCamera = cam.release;
          swapLayer(mediaEl, cam.el, within(cam.ready, 4000), fadeMs, kind);
        } else mountBackground(mediaEl, (shown ?? { kind: "transparent" }) as Background, { clock: mediaClock, fadeMs, kind });
      }
      syncClocked();
      // A new slide transitions: a copy of the old text goes out while the new text comes in.
      const sKey = JSON.stringify([f.text, f.footer, f.boxes, f.theme, f.textFrame, f.clearText, f.textBelow, f.textLook]);
      if (sKey !== slideKey) {
        slideEl.getAnimations?.().forEach((a) => a.cancel());
        if (slideKey && fadeMs > 0) {
          if (slideEl.textContent) {
            const ghost = slideEl.cloneNode(true) as HTMLElement;
            ghost.classList.add("sc-ghost");
            root.insertBefore(ghost, slideEl);
            play(ghost, kind, "prev", false, fadeMs);
            window.setTimeout(() => ghost.remove(), fadeMs + 50);
          }
          play(slideEl, kind, "next", false, fadeMs);
        }
        slideKey = sKey;
      }
      const hideText = f.clearText || (keyed && f.blackout);
      applyTheme(inner, f.theme);
      textBox.style.alignItems = VALIGN[f.theme.valign ?? "middle"];
      inner.textContent = f.text;
      placeFrame(textBox, f.textFrame);
      applyLook(textBox, f.textLook, "text");
      textBox.classList.toggle("hidden", hideText);
      textBox.classList.toggle("has-footer", !!f.footer && !f.textFrame);

      under.replaceChildren();
      extras.replaceChildren();
      const below = Math.max(0, f.textBelow ?? 0);
      extraRefs = [];
      (f.boxes ?? []).forEach((b, i) => {
        const host = i < below ? under : extras;
        if (b.kind !== "text") {
          mountShape(host, b, convertFileSrc);
          return;
        }
        const box = div("sc-text", host);
        placeFrame(box, b.frame);
        applyLook(box, b, "text");
        box.style.alignItems = VALIGN[b.theme.valign ?? "middle"];
        const bi = div("sc-text-inner", box);
        applyTheme(bi, b.theme);
        bi.textContent = b.text;
        extraRefs.push({ box, inner: bi, size: b.theme.size });
      });
      under.classList.toggle("hidden", hideText);
      extras.classList.toggle("hidden", hideText);
      for (const r of extraRefs) fit(r.box, r.inner, r.size);
      applyTheme(footer, { ...f.theme, align: "center" });
      footer.textContent = f.footer;
      footer.classList.toggle("hidden", hideText || !f.footer);
      fit(textBox, inner, f.theme.size);
      blackout.classList.toggle("on", f.blackout && !keyed);
      // On a key or see-through output, Blackout empties the picture instead.
      root.classList.toggle("sc-emptied", f.blackout && keyed);
      if (lt && ltMain && ltSub) {
        ltMain.textContent = f.lowerThird.text;
        ltSub.textContent = f.lowerThird.sub;
        ltSub.style.display = f.lowerThird.sub ? "" : "none";
        lt.classList.toggle("on", f.lowerThird.visible && !!f.lowerThird.text);
      }
      if (overlays) {
        const key = JSON.stringify(f.overlays ?? []);
        if (key !== overlayKey) {
          overlayKey = key;
          overlays.replaceChildren(
            ...(f.overlays ?? []).map((o) => {
              const img = document.createElement("img");
              img.className = `sc-overlay pos-${o.position}`;
              img.src = convertFileSrc(o.path);
              img.style.opacity = String(o.opacity);
              if (o.position !== "full") img.style.width = `${o.size}%`;
              return img;
            }),
          );
        }
      }
      tickBadge();
    },
    destroy() {
      window.removeEventListener("resize", onResize);
      window.clearInterval(badgeInterval);
      releaseCamera?.();
      releaseCamera = null;
    },
  };
}

function stage(root: HTMLElement, initial: StageLayout): Renderer {
  const wrap = div("sc-stage", root);
  const head = div("sc-stage-head", wrap);
  const song = document.createElement("span");
  const clock = document.createElement("span");
  head.append(song, clock);
  const bigClock = div("sc-stage-clock", wrap);
  const cur = div("sc-stage-cur", wrap);
  const inner = div("sc-text-inner", cur);
  const next = div("sc-stage-next", wrap);
  const foot = div("sc-stage-foot", wrap);
  const timerEl = div("sc-timer", foot);
  const msg = div("sc-msg", foot);
  let last: Frame | null = null;
  let layout = initial;
  const maxSize = (f: Frame) => Math.min(f.theme.size, STAGE_MAX[layout]);

  const tick = () => {
    clock.textContent = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    bigClock.textContent = clock.textContent;
    if (!last) return;
    const t = last.stageTimer;
    timerEl.hidden = !t;
    if (!t) return;
    const rem = timerRemaining(t);
    timerEl.textContent = fmtTimer(rem);
    timerEl.classList.toggle("over", rem < 0);
    timerEl.classList.toggle("warn", rem >= 0 && rem < 60_000);
  };
  const interval = window.setInterval(tick, 250);
  const onResize = () => last && fit(cur, inner, maxSize(last));
  window.addEventListener("resize", onResize);
  const applyLayout = () => {
    for (const l of STAGE_LAYOUTS) wrap.classList.toggle(`layout-${l.id}`, l.id === layout);
  };
  applyLayout();

  return {
    update(f) {
      last = f;
      song.textContent = f.label && f.label !== f.songTitle ? `${f.songTitle} · ${f.label}` : f.songTitle;
      applyTheme(inner, { ...f.theme, align: "center", shadow: false });
      inner.textContent = f.clearText || f.blackout ? "" : f.text;
      fit(cur, inner, maxSize(f));
      next.replaceChildren();
      if (f.nextText) {
        const label = document.createElement("b");
        label.textContent = "NEXT";
        next.append(label, document.createTextNode(f.nextText));
      }
      msg.textContent = f.message;
      tick();
    },
    destroy() {
      window.clearInterval(interval);
      window.removeEventListener("resize", onResize);
    },
    setLayout(l) {
      layout = l;
      applyLayout();
      onResize();
    },
  };
}

/**
 * A renderer for `role`. A "show" output from the outputs list passes its own `show` (layers and
 * what's behind); the old fixed roles map onto the same choices.
 */
export function createRenderer(host: HTMLElement, role: Role, stageLayout: StageLayout = "lyrics-next", show?: ShowOptions): Renderer {
  host.replaceChildren();
  host.classList.add("sc-root");
  host.classList.remove("sc-emptied");
  host.style.background = "";
  switch (role) {
    case "stage":
      return stage(host, stageLayout);
    case "stream":
      return audience(host, show ?? showOnly(["lowerThird"], "key"));
    case "key":
      return audience(host, show ?? showOnly(["text"], "black"));
    case "chroma":
      return audience(host, show ?? showOnly(["text"], "key"));
    default:
      return audience(host, show ?? AUDIENCE_SHOW);
  }
}

/** A blank frame, used before the operator sends anything. */
export const EMPTY_FRAME: Frame = {
  songTitle: "",
  label: "",
  text: "",
  footer: "",
  nextText: "",
  bg: DEFAULT_BG,
  blackout: false,
  clearText: false,
  lowerThird: { text: "", sub: "", visible: false },
  stageTimer: null,
  audienceTimer: null,
  overlays: [],
  message: "",
  theme: DEFAULT_THEME,
};

/**
 * Turns off the web page's own right-click menu (Reload, Inspect…), which has no place in an app.
 * Text boxes keep theirs for Cut, Copy and Paste; Stagecast's own right-click menus are unaffected.
 */
export function noBrowserMenu(): void {
  document.addEventListener("contextmenu", (e) => {
    const t = e.target as HTMLElement | null;
    if (t?.closest?.("input, textarea, [contenteditable]:not([contenteditable='false'])")) return;
    e.preventDefault();
  });
}
