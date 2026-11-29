import { drawLook, easeInOut, lookAt, type TransitionKind } from "../shared/transitions";
import { drawBackground, drawCover, drawLowerThirdOver, drawOverlays, drawText, lowerThirdFonts, lyricsFonts, objectImages } from "../shared/canvas-render";
import { followClock, savedKeyColor } from "../shared/render";
import { drawsMedia, frameRateOf, showsVideo, type OutputConfig } from "../shared/outputs";
import { type Frame, type MediaClock } from "../shared/types";
import { convertFileSrc } from "@tauri-apps/api/core";
import { pictureMessage, sendPicture, type PictureMessage } from "./frame-channel";
import { toast } from "./dom";
import { drawColor, openLive, webFeedImage, type Live } from "../shared/live";
import { lib } from "./state";

// ---------------------------------------------------------------- NDI and OMT outputs

// Each NDI or OMT output in the outputs list (Preferences ▸ Displays) is drawn here on its own
// canvas at its own size, with only its chosen layers, and handed to its sender in the backend
// (which repeats the last picture at the output's frame rate); the output's `dest` picks the transport. A picture is sent when what the output shows changes; while
// it shows a playing video, every frame is sent, about 30 a second.


interface Sender {
  cfg: OutputConfig;
  /** The picture as it is now, the one before a transition, and a scratch canvas to blend on. */
  now: CanvasRenderingContext2D;
  prev: CanvasRenderingContext2D;
  blend: CanvasRenderingContext2D;
  /** What the picture showed last time (layers' content), to notice changes. */
  key: string;
  trans: { start: number; ms: number; kind: TransitionKind } | null;
  busy: boolean;
  /** A newer frame arrived while sending; go again. */
  again: boolean;
  /** The message pictures are read into and sent from, reused while the size stays. */
  msg: PictureMessage | null;
}

const senders = new Map<string, Sender>();
let frame: Frame | null = null;
let ticker = 0;
/** The ticker's interval in ms, 0 while stopped. */
let tickMs = 0;
let lastWarning = 0;

function canvas2d(w: number, h: number): CanvasRenderingContext2D {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("no 2D canvas");
  return ctx;
}

// ---- pictures and videos the layers need

/** Pictures by path, loaded once. `null` = couldn't be loaded or read back; it's left out. */
const images = new Map<string, Promise<HTMLImageElement | null>>();

function loadImage(path: string): Promise<HTMLImageElement | null> {
  let p = images.get(path);
  if (!p) {
    const img = new Image();
    // Without this the canvas becomes "tainted" and its pixels can't be read back for NDI.
    img.crossOrigin = "anonymous";
    img.src = convertFileSrc(path);
    p = img.decode().then(
      () => img,
      () => null,
    );
    images.set(path, p);
  }
  return p;
}

/**
 * Hidden <video>s playing on the same clock as the screens, one per file, drawn into NDI pictures.
 * They have to be on the page (if tiny and invisible) for the browser to keep decoding them.
 */
const videos = new Map<string, HTMLVideoElement>();
let videoHost: HTMLElement | null = null;
/** Each video's clock, read from the latest frame. */
const clocks = new Map<string, () => MediaClock | undefined>();

function video(path: string, clock: () => MediaClock | undefined): HTMLVideoElement {
  clocks.set(path, clock);
  let v = videos.get(path);
  if (!v) {
    videoHost ??= Object.assign(document.body.appendChild(document.createElement("div")), {
      ariaHidden: "true",
    });
    videoHost.style.cssText = "position:fixed;left:0;top:0;width:2px;height:2px;opacity:0;pointer-events:none;overflow:hidden";
    v = document.createElement("video");
    v.crossOrigin = "anonymous";
    v.muted = true;
    v.playsInline = true;
    v.preload = "auto";
    v.src = convertFileSrc(path);
    videoHost.appendChild(v);
    followClock(v, () => clocks.get(path)?.());
    void v.play().catch(() => undefined);
    videos.set(path, v);
  }
  return v;
}

/** Drops videos no NDI output shows any more. */
/** Live inputs on the media layer (cameras, screen/window/NDI feeds, web pages), open while an NDI output shows them. */
const cameras = new Map<string, Live>();

const isLive = (kind: string | undefined): kind is "camera" | "feed" | "web" => kind === "camera" || kind === "feed" || kind === "web";

function camera(kind: "camera" | "feed" | "web", path: string): HTMLElement {
  const key = `${kind}:${path}`;
  let c = cameras.get(key);
  if (!c) {
    // A web page can't be drawn on a canvas: it comes as a captured picture of the page instead.
    c = kind === "web" ? webFeedImage(path) : openLive({ kind, path });
    cameras.set(key, c);
  }
  return c.el;
}

/** The natural size of a live picture, 0×0 until it has one. */
function liveSize(el: HTMLElement): [number, number] {
  if (el instanceof HTMLVideoElement) return [el.videoWidth, el.videoHeight];
  if (el instanceof HTMLImageElement) return [el.naturalWidth, el.naturalHeight];
  return [0, 0];
}

function pruneCameras(): void {
  const keep =
    frame && !frame.blackout && isLive(frame.media?.kind) && [...senders.values()].some(({ cfg }) => cfg.view === "show" && cfg.layers.input)
      ? `${frame.media!.kind}:${frame.media!.path}`
      : "";
  for (const [id, c] of cameras) {
    if (id === keep) continue;
    c.release();
    cameras.delete(id);
  }
}

function pruneVideos(keep: Set<string>): void {
  for (const [path, v] of videos) {
    if (keep.has(path)) continue;
    v.pause();
    v.removeAttribute("src");
    v.load();
    v.remove();
    videos.delete(path);
    clocks.delete(path);
  }
}

// ---- drawing

/** What the output shows, from the layers it draws; a change starts a transition. */
function contentKey(o: OutputConfig, f: Frame): string {
  const L = o.layers;
  return JSON.stringify([
    f.blackout,
    o.screenColorOn ? o.screenColor : 0,
    f.media && drawsMedia(L, f.media) ? [f.media.kind, f.media.path] : null,
    L.background ? f.bg : 0,
    L.text ? [f.clearText, f.text, f.footer, f.theme, f.textFrame, f.boxes, f.textBelow, f.textLook] : 0,
    L.overlays ? f.overlays : 0,
    L.lowerThird ? f.lowerThird : 0,
  ]);
}

/** Draws one output's picture as `f` has it now. */
async function draw(s: Sender, f: Frame): Promise<void> {
  const { cfg: o, now: ctx } = s;
  const { width: w, height: h } = ctx.canvas;
  const L = o.layers;
  const fonts = [...(L.text ? lyricsFonts(f, h) : []), ...(L.lowerThird ? lowerThirdFonts(h) : [])];
  // Without this the first picture in a font can be drawn in a fallback font.
  await Promise.all(fonts.map((font) => document.fonts.load(font).catch(() => [])));
  const bgPicture = L.background && f.bg.kind === "image" ? await loadImage(f.bg.path) : null;
  const mediaPicture = L.media && f.media?.kind === "image" ? await loadImage(f.media.path) : null;
  const logoPaths = L.overlays ? [...new Set((f.overlays ?? []).map((x) => x.path))] : [];
  const logos = new Map(await Promise.all(logoPaths.map(async (p) => [p, await loadImage(p)] as const)));
  const objPics = new Map(await Promise.all((L.text ? objectImages(f) : []).map(async (p) => [p, await loadImage(p)] as const)));

  ctx.clearRect(0, 0, w, h);
  if (o.behind !== "transparent") {
    ctx.fillStyle = o.behind === "key" ? savedKeyColor() : o.screenColorOn && o.screenColor ? o.screenColor : "#000";
    ctx.fillRect(0, 0, w, h);
  }
  if (f.blackout) return;
  if (f.media && drawsMedia(L, f.media)) {
    if (f.media.kind === "video") {
      const v = video(f.media.path, () => frame?.media ?? undefined);
      drawCover(ctx, v, v.videoWidth, v.videoHeight, w, h);
    } else if (isLive(f.media.kind)) {
      const el = camera(f.media.kind, f.media.path);
      const [iw, ih] = liveSize(el);
      // A feed that broke (closed window) draws nothing rather than stopping the output.
      try {
        if (iw) drawCover(ctx, el as CanvasImageSource, iw, ih, w, h);
      } catch {
        /* not decodable right now */
      }
    } else if (f.media.kind === "color") {
      drawColor(ctx, f.media.path, w, h);
    } else if (mediaPicture) drawCover(ctx, mediaPicture, mediaPicture.naturalWidth, mediaPicture.naturalHeight, w, h);
  }
  if (L.background) {
    if (f.bg.kind === "video") {
      const v = video(f.bg.path, () => (frame?.bgStart === undefined ? undefined : { start: frame.bgStart, loop: true }));
      ctx.fillStyle = "#000";
      ctx.fillRect(0, 0, w, h);
      drawCover(ctx, v, v.videoWidth, v.videoHeight, w, h);
    } else drawBackground(ctx, f.bg, w, h, bgPicture);
  }
  if (L.text && !f.clearText) drawText(ctx, f, w, h, objPics);
  if (L.overlays) drawOverlays(ctx, f.overlays ?? [], w, h, logos);
  if (L.lowerThird) drawLowerThirdOver(ctx, f, w, h);
}

/** Fresh canvases for a sender, and a redraw. */
function remake(s: Sender): void {
  const { width: w, height: h } = s.now.canvas;
  s.now = canvas2d(w, h);
  s.prev = canvas2d(w, h);
  s.blend = canvas2d(w, h);
  s.trans = null;
  s.key = "";
}

async function send(s: Sender, ctx: CanvasRenderingContext2D, started: number): Promise<void> {
  const { width: w, height: h } = ctx.canvas;
  if (s.msg?.pixels.length !== w * h * 4) s.msg = pictureMessage(w, h);
  try {
    s.msg.pixels.set(ctx.getImageData(0, 0, w, h).data);
  } catch (err) {
    // A picture the canvas may not read back: leave pictures out of this output from now on.
    console.error("NDI: pictures left out", err);
    for (const k of images.keys()) images.set(k, Promise.resolve(null));
    remake(s);
    return;
  }
  // The live stream's picture goes to the stream engine; every other one to its NDI or OMT sender.
  const transport = s.cfg.id === STREAM_ID ? "stream" : s.cfg.dest === "omt" ? "omt" : "ndi";
  const ms = Math.round((performance.now() - started) * 10) / 10;
  await sendPicture({ source: s.cfg.id, transport, w, h, ms }, s.msg);
}

/** Brings one output up to date: redraws, blends a running transition, and sends. */
async function step(s: Sender): Promise<void> {
  if (s.busy) {
    s.again = true;
    return;
  }
  s.busy = true;
  try {
    do {
      s.again = false;
      const f = frame;
      if (!f || !senders.has(s.cfg.id)) break;
      const key = contentKey(s.cfg, f);
      const changed = key !== s.key;
      const live = showsVideo(s.cfg, f);
      if (changed) {
        const kind = f.transition ?? "fade";
        const ms = kind === "cut" ? 0 : (f.transitionMs ?? 0);
        // The picture on air now becomes the one the transition starts from.
        if (s.key && ms > 0) {
          s.prev.clearRect(0, 0, s.prev.canvas.width, s.prev.canvas.height);
          s.prev.drawImage(s.trans ? s.blend.canvas : s.now.canvas, 0, 0);
          s.trans = { start: performance.now(), ms, kind };
        } else s.trans = null;
        s.key = key;
      }
      if (!changed && !live && !s.trans) break;
      const started = performance.now();
      await draw(s, f);
      let out = s.now;
      if (s.trans) {
        const t = (performance.now() - s.trans.start) / s.trans.ms;
        if (t >= 1) s.trans = null;
        else {
          // Over a solid backing the old picture can stay put; over a see-through one it has to go by itself.
          const look = lookAt(s.trans.kind, easeInOut(t), s.cfg.behind !== "transparent");
          const { width: w, height: h } = s.blend.canvas;
          s.blend.clearRect(0, 0, w, h);
          drawLook(s.blend, s.prev.canvas, look.prev, w, h);
          drawLook(s.blend, s.now.canvas, look.next, w, h);
          out = s.blend;
        }
      }
      await send(s, out, started);
    } while (s.again);
  } catch (err) {
    console.error("NDI frame not sent", err);
    if (Date.now() - lastWarning > 30_000) {
      lastWarning = Date.now();
      toast(`NDI picture could not be sent: ${String(err)}`);
    }
  } finally {
    s.busy = false;
  }
}

/** The video files the NDI outputs show right now. */
function videosInUse(): Set<string> {
  const paths = new Set<string>();
  if (!frame || frame.blackout) return paths;
  for (const { cfg } of senders.values()) {
    if (cfg.view !== "show") continue;
    if (cfg.layers.media && frame.media?.kind === "video") paths.add(frame.media.path);
    if (cfg.layers.background && frame.bg.kind === "video") paths.add(frame.bg.path);
  }
  return paths;
}

/** Every NDI output that needs a new picture now: all of them on a change, the moving ones on each tick. */
function stepAll(changed: boolean): void {
  if (changed) {
    pruneVideos(videosInUse());
    pruneCameras();
  }
  for (const s of senders.values()) {
    if (changed || s.trans || (frame && showsVideo(s.cfg, frame))) void step(s);
  }
  // Keep ticking while something moves, at the fastest moving output's frame rate; stop when everything is still.
  const moving = [...senders.values()].filter((s) => s.trans || (frame && showsVideo(s.cfg, frame)));
  const ms = moving.length ? Math.min(...moving.map(({ cfg }) => (1000 * frameRateOf(cfg).d) / frameRateOf(cfg).n)) : 0;
  if (ms !== tickMs) {
    if (ticker) window.clearInterval(ticker);
    ticker = ms ? window.setInterval(() => stepAll(false), ms) : 0;
    tickMs = ms;
  }
}

/** The latest frame from the operator: NDI outputs redraw what changed. */
export function scheduleNdi(f: Frame): void {
  frame = f;
  if (senders.size) stepAll(true);
}

/**
 * The NDI outputs that are on (from operator/outputs.ts). New or resized ones start from a fresh
 * picture; ones switched off are dropped.
 */
/** The live stream is drawn like an NDI output, under this id (see setStreamOutput). */
export const STREAM_ID = "__stream";
let ndiList: OutputConfig[] = [];
let streamCfg: OutputConfig | null = null;

export function setNdiOutputs(list: OutputConfig[]): void {
  ndiList = list;
  syncSenders();
}

/** Starts (or, with null, stops) drawing the live stream's picture. */
export function setStreamOutput(cfg: OutputConfig | null): void {
  streamCfg = cfg ? { ...cfg, id: STREAM_ID } : null;
  syncSenders();
}

function syncSenders(): void {
  const list = streamCfg ? [...ndiList, streamCfg] : ndiList;
  for (const id of [...senders.keys()]) if (!list.some((o) => o.id === id)) senders.delete(id);
  for (const o of list) {
    const s = senders.get(o.id);
    const sized = s && s.now.canvas.width === o.width && s.now.canvas.height === o.height;
    if (s && sized) {
      if (JSON.stringify([s.cfg.layers, s.cfg.behind]) !== JSON.stringify([o.layers, o.behind])) s.key = "";
      s.cfg = o;
      continue;
    }
    senders.set(o.id, {
      cfg: o,
      now: canvas2d(o.width, o.height),
      prev: canvas2d(o.width, o.height),
      blend: canvas2d(o.width, o.height),
      key: "",
      trans: null,
      busy: false,
      again: false,
      msg: null,
    });
  }
  if (!senders.size) {
    pruneVideos(new Set());
    pruneCameras();
    if (ticker) window.clearInterval(ticker);
    ticker = 0;
    tickMs = 0;
    return;
  }
  // The new senders need a first picture; the key colour may have changed too.
  for (const s of senders.values()) s.key = "";
  if (frame) stepAll(true);
}

/** Scripture and media items are generated; drop the ones no playlist entry uses. */
export function pruneHidden(): void {
  const used = new Set(lib.services.flatMap((s) => s.items.map((p) => p.songId)));
  lib.songs = lib.songs.filter((s) => !s.kind || s.kind === "song" || used.has(s.id));
}
