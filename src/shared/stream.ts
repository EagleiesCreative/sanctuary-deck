// ---------------------------------------------------------------- live stream settings

// Where the live stream goes (YouTube, Facebook or any RTMP server), what it shows and its sound,
// set in Preferences ▸ Streaming and used by the Stream button in the toolbar (operator/stream.ts).
// Kept on this computer: the stream key is a secret and the audio input is this machine's.

export type StreamService = "youtube" | "facebook" | "custom";

export interface StreamSettings {
  service: StreamService;
  /** Server address without the key (rtmp:// or rtmps://). */
  server: string;
  /** The stream key the service gives. */
  key: string;
  /** What the stream shows: "all" (every layer) or an output's id from the outputs list (its layers). */
  source: string;
  /** "1280x720" or "1920x1080". */
  size: string;
  /** Video bitrate in kbit/s. */
  bitrate: number;
  /** Audio input name; "" = no sound (silence is sent). */
  audio: string;
  /** FFmpeg to use instead of looking for one; "" = look. */
  ffmpegPath: string;
}

export const STREAM_STORAGE = "stagecast.stream";
export const STREAM_EVENT = "stream-settings";
/** Sent by the setup guide's Start Stream button; the operator window starts the stream. */
export const STREAM_GO_EVENT = "stream-go";

export const SERVICES: { id: StreamService; name: string; server: string }[] = [
  { id: "youtube", name: "YouTube", server: "rtmp://a.rtmp.youtube.com/live2" },
  { id: "facebook", name: "Facebook", server: "rtmps://live-api-s.facebook.com:443/rtmp/" },
  { id: "custom", name: "Other (RTMP)", server: "" },
];

export const STREAM_SIZES = [
  { id: "1280x720", name: "1280 × 720 (lighter)", bitrate: 3500 },
  { id: "1920x1080", name: "1920 × 1080", bitrate: 6000 },
];

export const DEFAULT_STREAM: StreamSettings = {
  service: "youtube",
  server: SERVICES[0].server,
  key: "",
  source: "all",
  size: "1280x720",
  bitrate: 3500,
  audio: "",
  ffmpegPath: "",
};

export function loadStream(): StreamSettings {
  try {
    const raw = JSON.parse(localStorage.getItem(STREAM_STORAGE) ?? "null") as Partial<StreamSettings> | null;
    if (!raw || typeof raw !== "object") return { ...DEFAULT_STREAM };
    const s = { ...DEFAULT_STREAM, ...raw };
    if (!SERVICES.some((x) => x.id === s.service)) s.service = "custom";
    if (!STREAM_SIZES.some((x) => x.id === s.size)) s.size = DEFAULT_STREAM.size;
    s.bitrate = Math.min(20000, Math.max(500, Math.round(Number(s.bitrate) || DEFAULT_STREAM.bitrate)));
    return s;
  } catch {
    return { ...DEFAULT_STREAM };
  }
}

export function saveStream(s: StreamSettings): void {
  try {
    localStorage.setItem(STREAM_STORAGE, JSON.stringify(s));
  } catch {
    /* storage unavailable: the settings last until restart */
  }
}

/** The full address FFmpeg sends to: the server, then the key. */
export function streamUrl(s: StreamSettings): string {
  const server = s.server.trim();
  const key = s.key.trim();
  if (!server || !key) return "";
  return `${server.replace(/\/+$/, "")}/${key}`;
}

/** What's missing before Go Live can work, in words; "" when ready. */
export function streamProblem(s: StreamSettings): string {
  if (!s.server.trim()) return "Set the server address in Preferences ▸ Streaming.";
  if (!/^rtmps?:\/\//i.test(s.server.trim())) return "The server address has to start with rtmp:// or rtmps://.";
  if (!s.key.trim()) return "Paste the stream key in Preferences ▸ Streaming.";
  return "";
}

export function streamSize(s: StreamSettings): { w: number; h: number } {
  const [w, h] = s.size.split("x").map(Number);
  return { w: w || 1280, h: h || 720 };
}

/** "1:02:03" or "02:03". */
export function fmtElapsed(ms: number): string {
  const t = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const sec = t % 60;
  const two = (n: number): string => String(n).padStart(2, "0");
  return h ? `${h}:${two(m)}:${two(sec)}` : `${two(m)}:${two(sec)}`;
}
