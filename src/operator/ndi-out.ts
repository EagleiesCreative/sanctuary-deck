import { drawLook, easeInOut, lookAt, type TransitionKind } from "../shared/transitions";
import { lyricsFonts, lowerThirdFonts, drawLyrics, drawLowerThird } from "../shared/canvas-render";
import { type Background, type Frame } from "../shared/types";
import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { toast } from "./dom";
import { buildFrame } from "./frame";
import { lib } from "./state";

// ---------------------------------------------------------------- NDI output

// Lyrics and the lower third go out as two NDI sources (Preferences ▸ Displays ▸ NDI). A picture
// is drawn and sent only when what a source shows changes; the backend repeats it at 30 fps.
const NDI_W = 1920;
const NDI_H = 1080;
type NdiSource = "lyrics" | "lower";
let ndiOn = false;
let ndiBusy = false;
let ndiPending: Frame | null = null;
let lastNdiWarning = 0;
/** What each source last sent, so unchanged pictures aren't redrawn. */
const ndiSent: Record<NdiSource, string> = { lyrics: "", lower: "" };
let ndiCanvases: Record<NdiSource, CanvasRenderingContext2D> | null = null;
/** The lyrics picture last sent, to fade from; and a scratch canvas to blend on. */
let ndiPrev: CanvasRenderingContext2D | null = null;
let ndiBlend: CanvasRenderingContext2D | null = null;
/** Pictures per second while fading (each is a full 1080p frame over IPC, so kept modest). */
const NDI_FADE_FPS = 25;

/** Background pictures by path, loaded once. `null` = couldn't be loaded or drawn; it's left out. */
const ndiImages = new Map<string, Promise<HTMLImageElement | null>>();

function loadImage(path: string): Promise<HTMLImageElement | null> {
  let p = ndiImages.get(path);
  if (!p) {
    const img = new Image();
    // Without this the canvas becomes "tainted" and its pixels can't be read back for NDI.
    img.crossOrigin = "anonymous";
    img.src = convertFileSrc(path);
    p = img.decode().then(
      () => img,
      () => null,
    );
    ndiImages.set(path, p);
  }
  return p;
}

const bgImage = (bg: Background): Promise<HTMLImageElement | null> => (bg.kind === "image" ? loadImage(bg.path) : Promise.resolve(null));

/** The overlay pictures a frame needs, loaded. */
async function overlayImages(f: Frame): Promise<Map<string, HTMLImageElement | null>> {
  const paths = [...new Set((f.overlays ?? []).map((o) => o.path))];
  const loaded = await Promise.all(paths.map(loadImage));
  return new Map(paths.map((p, i) => [p, loaded[i]]));
}

function canvas2d(): CanvasRenderingContext2D {
  const c = document.createElement("canvas");
  c.width = NDI_W;
  c.height = NDI_H;
  const ctx = c.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("no 2D canvas");
  return ctx;
}

const sendPicture = (source: NdiSource, img: ImageData): Promise<unknown> =>
  invoke("ndi_frame", new Uint8Array(img.data.buffer), {
    headers: { "x-source": source, "x-width": String(NDI_W), "x-height": String(NDI_H) },
  });

/**
 * Plays the transition on NDI Lyrics from the last picture to `next` over `ms`, sending the
 * in-between pictures. Stops early when a newer frame is waiting (that one starts from wherever this got to).
 */
async function fadeLyrics(next: CanvasRenderingContext2D, ms: number, kind: TransitionKind): Promise<void> {
  if (!ndiPrev || ms <= 0 || kind === "cut") return;
  ndiBlend ??= canvas2d();
  const steps = Math.max(2, Math.round((ms / 1000) * NDI_FADE_FPS));
  const t0 = performance.now();
  for (let i = 1; i < steps; i++) {
    if (ndiPending) return;
    // NDI Lyrics can be see-through (for keying), so the old picture always has to go by itself.
    const look = lookAt(kind, easeInOut(i / steps), false);
    ndiBlend.clearRect(0, 0, NDI_W, NDI_H);
    drawLook(ndiBlend, ndiPrev.canvas, look.prev, NDI_W, NDI_H);
    drawLook(ndiBlend, next.canvas, look.next, NDI_W, NDI_H);
    await sendPicture("lyrics", ndiBlend.getImageData(0, 0, NDI_W, NDI_H));
    const wait = t0 + (ms * (i + 1)) / steps - performance.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  }
}

/** Keeps a copy of the lyrics picture just sent, to fade from next time. */
function keepLyrics(from: CanvasRenderingContext2D): void {
  ndiPrev ??= canvas2d();
  ndiPrev.clearRect(0, 0, NDI_W, NDI_H);
  ndiPrev.drawImage(from.canvas, 0, 0);
}

function ndiContexts(): Record<NdiSource, CanvasRenderingContext2D> {
  if (!ndiCanvases) {
    const make = () => {
      const c = document.createElement("canvas");
      c.width = NDI_W;
      c.height = NDI_H;
      const ctx = c.getContext("2d", { willReadFrequently: true });
      if (!ctx) throw new Error("no 2D canvas");
      return ctx;
    };
    ndiCanvases = { lyrics: make(), lower: make() };
  }
  return ndiCanvases;
}

/** Queues the latest frame for NDI; frames that arrive while one is being sent are coalesced. */
export function scheduleNdi(frame: Frame): void {
  if (!ndiOn) return;
  ndiPending = frame;
  if (ndiBusy) return;
  ndiBusy = true;
  setTimeout(() => void drainNdi(), 0);
}

async function drainNdi(): Promise<void> {
  try {
    while (ndiPending && ndiOn) {
      const f = ndiPending;
      ndiPending = null;
      await sendNdi(f);
    }
  } finally {
    ndiBusy = false;
  }
}

async function sendNdi(f: Frame): Promise<void> {
  const keys: Record<NdiSource, string> = {
    lyrics: JSON.stringify([f.bg, f.text, f.footer, f.theme, f.textFrame, f.boxes, f.blackout, f.clearText, f.overlays]),
    lower: JSON.stringify(f.lowerThird),
  };
  for (const source of ["lyrics", "lower"] as const) {
    if (keys[source] === ndiSent[source]) continue;
    try {
      // Without this the first picture in a font can be drawn in a fallback font.
      const fonts = source === "lyrics" ? lyricsFonts(f, NDI_H) : lowerThirdFonts(NDI_H);
      await Promise.all(fonts.map((font) => document.fonts.load(font).catch(() => [])));
      const ctx = ndiContexts()[source];
      let img: ImageData;
      if (source === "lyrics") {
        const picture = await bgImage(f.bg);
        const overlays = await overlayImages(f);
        drawLyrics(ctx, f, NDI_W, NDI_H, picture, overlays);
        try {
          img = ctx.getImageData(0, 0, NDI_W, NDI_H);
        } catch (err) {
          // A picture the canvas may not read back: send the frame without pictures from now on.
          console.error("NDI: pictures left out", err);
          if (f.bg.kind === "image") ndiImages.set(f.bg.path, Promise.resolve(null));
          for (const p of overlays.keys()) ndiImages.set(p, Promise.resolve(null));
          ndiCanvases = null;
          const fresh = ndiContexts()[source];
          drawLyrics(fresh, f, NDI_W, NDI_H, null);
          img = fresh.getImageData(0, 0, NDI_W, NDI_H);
        }
        await fadeLyrics(ndiContexts().lyrics, f.transitionMs ?? 0, f.transition ?? "fade");
      } else {
        drawLowerThird(ctx, f, NDI_W, NDI_H);
        img = ctx.getImageData(0, 0, NDI_W, NDI_H);
      }
      await sendPicture(source, img);
      if (source === "lyrics") keepLyrics(ndiContexts().lyrics);
      ndiSent[source] = keys[source];
    } catch (err) {
      console.error("NDI frame not sent", err);
      if (Date.now() - lastNdiWarning < 30_000) continue;
      lastNdiWarning = Date.now();
      toast(`NDI picture could not be sent: ${String(err)}`);
    }
  }
}

/** NDI switched on or off (here at launch, or from Preferences). Turning on sends the current picture. */
function setNdiOn(on: boolean, sendNow: boolean): void {
  ndiOn = on;
  ndiPrev = null;
  ndiSent.lyrics = "";
  ndiSent.lower = "";
  if (on && sendNow) scheduleNdi(buildFrame());
}

/** Turns NDI back on at launch if it was on (Preferences ▸ Displays owns the switch). */
export async function startNdiIfOn(): Promise<void> {
  try {
    if (localStorage.getItem("stagecast.ndi.on") === "1") {
      await invoke("ndi_start");
      setNdiOn(true, false);
    } else {
      // A reloaded window: NDI may still be running in the backend.
      const st = await invoke<{ running: boolean }>("ndi_status");
      setNdiOn(st.running, false);
    }
  } catch (err) {
    toast(`NDI could not start: ${String(err)}`);
  }
}

/** Scripture and media items are generated; drop the ones no playlist entry uses. */
export function pruneHidden(): void {
  const used = new Set(lib.services.flatMap((s) => s.items.map((p) => p.songId)));
  lib.songs = lib.songs.filter((s) => !s.kind || s.kind === "song" || used.has(s.id));
}

/** Wires this module's controls. Called once from main.ts, in the original order. */
export function initNdiOut(): void {

  void listen<boolean>("ndi-changed", (e) => setNdiOn(e.payload, true));
}
