import { invoke } from "@tauri-apps/api/core";

// Network-output pictures (NDI, OMT, the live stream) go to the backend over a local WebSocket
// (src-tauri/src/frames.rs). A 1080p picture is about 8 MB, up to 30 a second; Tauri's command
// channel copies bodies that large slowly on Windows, which made NDI lag in vMix there.
// If the socket can't be opened the pictures go the old way, through `invoke`.

export interface PictureMeta {
  /** The output's id. */
  source: string;
  transport: "ndi" | "omt" | "stream";
  w: number;
  h: number;
  /** How long drawing and reading back this picture took (shown in Preferences). */
  ms?: number;
}

let socket: Promise<WebSocket | null> | null = null;
/** Replies come back in the order pictures were sent: one waiting callback per picture. */
const waiting: { ok: () => void; fail: (e: Error) => void }[] = [];
/** After the socket failed, wait before trying it again. */
let retryAt = 0;

function open(): Promise<WebSocket | null> {
  if (socket) return socket;
  if (Date.now() < retryAt) return Promise.resolve(null);
  socket = invoke<string>("frame_socket")
    .then(
      (url) =>
        new Promise<WebSocket | null>((resolve) => {
          const ws = new WebSocket(url);
          ws.binaryType = "arraybuffer";
          ws.onopen = () => resolve(ws);
          ws.onmessage = (ev) => {
            const w = waiting.shift();
            if (!w) return;
            if (ev.data === "ok") w.ok();
            else w.fail(new Error(String(ev.data)));
          };
          ws.onclose = () => {
            resolve(null);
            socket = null;
            retryAt = Date.now() + 5000;
            for (const w of waiting.splice(0)) w.fail(new Error("picture channel closed"));
          };
        }),
    )
    .catch((err: unknown) => {
      console.warn("NDI picture channel unavailable; using the slower path", err);
      socket = null;
      retryAt = Date.now() + 5000;
      return null;
    });
  return socket;
}

/**
 * One message: header length (4 bytes, little-endian), the JSON header, then the RGBA rows.
 * `pixels` is the part of `msg` the picture goes in, so it can be read straight into it.
 */
export interface PictureMessage {
  msg: Uint8Array<ArrayBuffer>;
  pixels: Uint8Array<ArrayBuffer>;
  /** Where the header ends; it is rewritten for each picture (the draw time changes). */
  headAt: number;
}

/** Room for a header: the JSON is padded with spaces to this many bytes. */
const HEAD_ROOM = 256;

/** A message with room for one w×h picture. */
export function pictureMessage(w: number, h: number): PictureMessage {
  const msg = new Uint8Array(4 + HEAD_ROOM + w * h * 4);
  return { msg, pixels: msg.subarray(4 + HEAD_ROOM), headAt: 4 + HEAD_ROOM };
}

/** Writes the header into a message made by `pictureMessage`. */
export function setHeader(m: PictureMessage, meta: PictureMeta): void {
  const head = new TextEncoder().encode(JSON.stringify(meta));
  if (head.length > HEAD_ROOM) throw new Error("picture header too long");
  new DataView(m.msg.buffer).setUint32(0, HEAD_ROOM, true);
  m.msg.fill(0x20, 4, m.headAt);
  m.msg.set(head, 4);
}

export function packPicture(meta: PictureMeta, rgba: Uint8Array): Uint8Array<ArrayBuffer> {
  const m = pictureMessage(meta.w, meta.h);
  setHeader(m, meta);
  m.pixels.set(rgba);
  return m.msg;
}

function viaInvoke(meta: PictureMeta, rgba: Uint8Array): Promise<void> {
  if (meta.transport === "stream") {
    return invoke("stream_frame", rgba, { headers: { "x-width": String(meta.w), "x-height": String(meta.h) } });
  }
  return invoke("ndi_frame", rgba, {
    headers: { "x-source": meta.source, "x-transport": meta.transport, "x-width": String(meta.w), "x-height": String(meta.h) },
  });
}

/**
 * Hands one picture, already in `m.pixels`, to its sender; resolves once the backend has it.
 * The message can be reused for the next picture after that.
 */
export async function sendPicture(meta: PictureMeta, m: PictureMessage): Promise<void> {
  const ws = await open();
  if (!ws || ws.readyState !== WebSocket.OPEN) return viaInvoke(meta, m.pixels);
  setHeader(m, meta);
  const done = new Promise<void>((ok, fail) => waiting.push({ ok, fail }));
  ws.send(m.msg);
  return done;
}
