// ---------------------------------------------------------------- live inputs on the media layer

// One element for whatever live input the media layer shows: a camera (opened in this window), a
// screen, window or NDI source (motion JPEG from the app's own feed server, src-tauri/src/feeds.rs),
// a web page, or a colour or test pattern. The screens (render.ts), the NDI outputs (ndi-out.ts) and
// the operator's input tiles all use it.
import { invoke } from "@tauri-apps/api/core";
import { cameraVideo } from "./camera";
import { colorCss, videoEmbed, type FeedSource } from "./inputs";
import type { MediaView } from "./types";

export type LiveKind = "camera" | "feed" | "web" | "color";

export const isLive = (v: { kind: string } | null | undefined): v is MediaView & { kind: LiveKind } =>
  !!v && (v.kind === "camera" || v.kind === "feed" || v.kind === "web" || v.kind === "color");

let base: Promise<string> | null = null;

/** Where the app serves screens, windows and NDI sources (`http://127.0.0.1:<port>`). */
export function feedBase(): Promise<string> {
  base ??= invoke<string>("feeds_base").catch((err: unknown) => {
    base = null;
    throw err;
  });
  return base;
}

/** The address of a feed; `width` asks for a small preview. */
export async function feedUrl(id: string, width?: number): Promise<string> {
  return `${await feedBase()}/feed/${encodeURIComponent(id)}${width ? `?w=${Math.round(width)}` : ""}`;
}

/** Why a feed isn't showing, in words for the person, if the app knows. */
export function feedProblem(id: string): Promise<string | null> {
  return invoke<string | null>("feed_problem", { id }).catch(() => null);
}

// A transparent pixel: pointing an <img> at it closes its feed connection.
const BLANK = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";

export interface Live {
  el: HTMLElement;
  /** Settles on the first picture (or when it can't be had), so a transition never shows black. */
  ready: Promise<void>;
  /** Closes the camera or the feed connection. */
  release: () => void;
}

function settle(p: Promise<unknown>, ms: number): Promise<void> {
  return Promise.race([p.then(() => undefined, () => undefined), new Promise<void>((r) => window.setTimeout(r, ms))]);
}

/** A screen, window or NDI feed as an <img>; `width` asks for a small preview. */
export function feedImage(feedId: string | Promise<string>, width?: number): Live {
  const id = Promise.resolve(feedId);
  const img = document.createElement("img");
  img.alt = "";
  img.draggable = false;
  // The feed server allows this, so the NDI outputs can draw it and still read their pixels.
  img.crossOrigin = "anonymous";
  img.style.background = "#000";
  let released = false;
  const loaded = new Promise<void>((resolve, reject) => {
    img.addEventListener("load", () => resolve(), { once: true });
    img.addEventListener("error", () => reject(new Error("feed")), { once: true });
  });
  img.addEventListener("error", () => {
    if (released) return;
    // No broken-picture icon: whatever is under it shows instead.
    img.style.visibility = "hidden";
    void id.then(feedProblem).then((why) => {
      if (why) {
        img.title = why;
        console.warn("input not showing", id, why);
      }
    });
  });
  img.addEventListener("load", () => (img.style.visibility = ""));
  void id.then((i) => feedUrl(i, width)).then(
    (url) => {
      if (!released) img.src = url;
    },
    (err: unknown) => console.error("input server", err),
  );
  return {
    el: img,
    ready: settle(loaded, 3000),
    release: () => {
      if (released) return;
      released = true;
      img.src = BLANK;
    },
  };
}

/**
 * True in the one window that plays a web video's sound: the operator. Every screen draws its own
 * copy of the page, so the others stay silent (no echo).
 */
function soundHere(): boolean {
  try {
    return (window as unknown as { __TAURI_INTERNALS__?: { metadata?: { currentWindow?: { label?: string } } } }).__TAURI_INTERNALS__?.metadata?.currentWindow?.label === "main";
  } catch {
    return false;
  }
}

/** A video site's player with its sound off. */
function silenced(embed: string): string {
  const u = new URL(embed);
  u.searchParams.set(u.hostname.includes("vimeo") ? "muted" : "mute", "1");
  return u.href;
}

/**
 * A web page as a captured picture, for outputs that draw on a canvas (NDI): the app opens the
 * page in a window of its own, out of sight, and serves that window like a captured one.
 * Video sites play muted there: the operator already plays their sound.
 */
export function webFeedImage(url: string): Live {
  const id = (async () => {
    const embed = videoEmbed(url);
    const page = embed ? `${await feedBase()}/web?u=${encodeURIComponent(silenced(embed))}` : url;
    return invoke<string>("web_feed", { url: page });
  })();
  return feedImage(id);
}

/**
 * A web page, shown but not clickable (it's a picture on the screens). A YouTube or Vimeo link
 * plays in that site's own player, from a page the app serves (their players refuse other ways).
 */
export function webFrame(url: string, opts: { muted?: boolean } = {}): Live {
  const f = document.createElement("iframe");
  f.setAttribute("allow", "autoplay; encrypted-media; fullscreen");
  f.setAttribute("tabindex", "-1");
  Object.assign(f.style, { border: "0", background: "#fff", pointerEvents: "none" });
  const loaded = new Promise<void>((r) => f.addEventListener("load", () => r(), { once: true }));
  let released = false;
  const embed = videoEmbed(url);
  if (embed) {
    f.style.background = "#000";
    const muted = opts.muted ?? !soundHere();
    void feedBase().then(
      (base) => {
        if (!released) f.src = `${base}/web?u=${encodeURIComponent(muted ? silenced(embed) : embed)}`;
      },
      () => {
        if (!released) f.src = embed;
      },
    );
  } else {
    f.setAttribute("sandbox", "allow-scripts allow-same-origin allow-forms");
    f.setAttribute("referrerpolicy", "no-referrer");
    f.src = url;
  }
  return {
    el: f,
    ready: settle(loaded, 4000),
    release: () => {
      released = true;
      f.src = "about:blank";
    },
  };
}

/** A solid colour or test pattern. */
export function colorBlock(value: string): Live {
  const d = document.createElement("div");
  d.style.background = colorCss(value);
  return { el: d, ready: Promise.resolve(), release: () => undefined };
}

/** The element for a live media-layer view. */
export function openLive(v: MediaView & { kind: LiveKind }): Live {
  switch (v.kind) {
    case "camera":
      return cameraVideo(v.path);
    case "feed":
      return feedImage(v.path);
    case "web":
      return webFrame(v.path);
    case "color":
      return colorBlock(v.path);
  }
}

/** Fills a canvas with a colour input (NDI outputs draw these themselves). */
export function drawColor(ctx: CanvasRenderingContext2D, value: string, w: number, h: number): void {
  if (value === "pattern:bars") {
    const bars = ["#c0c0c0", "#c0c000", "#00c0c0", "#00c000", "#c000c0", "#c00000", "#0000c0"];
    bars.forEach((c, i) => {
      ctx.fillStyle = c;
      ctx.fillRect(Math.floor((i * w) / bars.length), 0, Math.ceil(w / bars.length) + 1, h);
    });
    return;
  }
  if (value === "pattern:grid") {
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = "#fff";
    for (let i = 0; i <= 10; i++) {
      ctx.fillRect(Math.round((i * w) / 10) - 1, 0, 2, h);
      ctx.fillRect(0, Math.round((i * h) / 10) - 1, w, 2);
    }
    return;
  }
  ctx.fillStyle = colorCss(value);
  ctx.fillRect(0, 0, w, h);
}

// ---------------------------------------------------------------- finding capture sources

interface RawSources {
  screens: { id: string; name: string; width: number; height: number; primary: boolean }[];
  windows: { id: string; app: string; title: string; width: number; height: number }[];
  ndi: string[];
  captureProblem: string | null;
  ndiProblem: string | null;
}

export interface FoundSources {
  screens: (FeedSource & { detail: string })[];
  windows: (FeedSource & { detail: string })[];
  ndi: FeedSource[];
  captureProblem: string | null;
  ndiProblem: string | null;
}

/** A window's label: "Keynote — Sermon.key", or just the app when it has no title. */
export const windowLabel = (app: string, title: string): string => (app && title && app !== title ? `${app} — ${title}` : title || app);

/** Screens, windows and NDI sources the app can capture now; `kind` limits the (slower) search. */
export async function captureSources(kind: "screens" | "windows" | "ndi" | "all"): Promise<FoundSources> {
  const r = await invoke<RawSources>("capture_sources", { kind });
  return {
    screens: r.screens.map((s) => ({ id: s.id, label: s.name, detail: `${s.width} × ${s.height}${s.primary ? " · main" : ""}` })),
    windows: r.windows.map((w) => ({ id: w.id, label: windowLabel(w.app, w.title), detail: `${w.width} × ${w.height}` })),
    ndi: r.ndi.map((n) => ({ id: `ndi:${n}`, label: n })),
    captureProblem: r.captureProblem,
    ndiProblem: r.ndiProblem,
  };
}
