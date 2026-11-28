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

/** One message: header length (4 bytes, little-endian), the JSON header, then the RGBA rows. */
export function packPicture(meta: PictureMeta, rgba: Uint8Array): Uint8Array<ArrayBuffer> {
  const head = new TextEncoder().encode(JSON.stringify(meta));
  const out = new Uint8Array(4 + head.length + rgba.length);
  new DataView(out.buffer).setUint32(0, head.length, true);
  out.set(head, 4);
  out.set(rgba, 4 + head.length);
  return out;
}

function viaInvoke(meta: PictureMeta, rgba: Uint8Array): Promise<void> {
  if (meta.transport === "stream") {
    return invoke("stream_frame", rgba, { headers: { "x-width": String(meta.w), "x-height": String(meta.h) } });
  }
  return invoke("ndi_frame", rgba, {
    headers: { "x-source": meta.source, "x-transport": meta.transport, "x-width": String(meta.w), "x-height": String(meta.h) },
  });
}

/** Hands one picture to its sender; resolves once the backend has it. */
export async function sendPicture(meta: PictureMeta, rgba: Uint8Array): Promise<void> {
  const ws = await open();
  if (!ws || ws.readyState !== WebSocket.OPEN) return viaInvoke(meta, rgba);
  const done = new Promise<void>((ok, fail) => waiting.push({ ok, fail }));
  ws.send(packPicture(meta, rgba));
  return done;
}
