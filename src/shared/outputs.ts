// Outputs: every screen and NDI/OMT source Stagecast feeds, each with its own resolution and layers.
// Kept per computer (localStorage, shared by the operator, Preferences and output windows), since
// displays and NDI names belong to the machine, not the library.

export type OutputLayer = "background" | "media" | "input" | "text" | "lowerThird" | "overlays" | "countdown";

export const OUTPUT_LAYERS: { id: OutputLayer; name: string; hint: string }[] = [
  { id: "media", name: "Media", hint: "The picture or video playing behind the slides" },
  { id: "input", name: "Video Input", hint: "A camera, screen, window, NDI source, web page or colour" },
  { id: "background", name: "Background", hint: "Each slide's own colour, picture or video" },
  { id: "text", name: "Text", hint: "The slide's words, extra text boxes and reference" },
  { id: "overlays", name: "Logos", hint: "Logo and bug overlays" },
  { id: "lowerThird", name: "Lower third", hint: "The name/title strip from Props" },
  { id: "countdown", name: "Countdown", hint: "A countdown shown to the audience" },
];

/** What fills the picture where no layer is drawn. Transparent only means something on NDI and OMT. */
export type Behind = "black" | "key" | "transparent";

export type TestPattern = "off" | "grid" | "bars" | "focus";

export interface OutputDiagnostics {
  identify: boolean;
  pattern: TestPattern;
}

export interface OutputConfig {
  id: string;
  name: string;
  /** Switched on: a display output's window is open, an NDI or OMT output is sending. */
  on: boolean;
  dest: "display" | NetworkDest;
  /** Display outputs: which display (index from list_monitors), and its name to find it again if the order changes. */
  monitor?: number;
  monitorName?: string;
  /** Display outputs: unassigned virtual screen placeholder (e.g. pre-configuring screens before connecting projectors). */
  placeholder?: boolean;
  /** Display outputs: a normal window instead of full screen (to test on one screen). */
  windowed?: boolean;
  /** NDI and OMT outputs: the source name receivers see. */
  ndiName?: string;
  /** NDI and OMT outputs: frames per second, one of FRAME_RATES' ids (29.97 when left out). */
  fps?: string;
  /** "show" draws the chosen layers; "stage" is the band's confidence screen (current/next slide, clock, timer). */
  view: "show" | "stage";
  /** Picture size in pixels; 0×0 = the display's own size (NDI always has a size). */
  width: number;
  height: number;
  layers: Record<OutputLayer, boolean>;
  behind: Behind;
  /** Optional solid screen background colour override ("Screen Color" in Screen Configuration). */
  screenColorOn?: boolean;
  screenColor?: string;
  /** Per-output projector/display trim in % (50–150, 100 = neutral). */
  brightness?: number;
  contrast?: number;
}

/** Network video transports: NDI, or OMT (Open Media Transport, the open-source alternative). */
export type NetworkDest = "ndi" | "omt";

/** Frame rates a network output can send at; match the receiver's (vMix: Settings ▸ General). */
export const FRAME_RATES: { id: string; name: string; n: number; d: number }[] = [
  { id: "23.976", name: "23.976 fps", n: 24000, d: 1001 },
  { id: "24", name: "24 fps", n: 24, d: 1 },
  { id: "25", name: "25 fps (PAL)", n: 25, d: 1 },
  { id: "29.97", name: "29.97 fps (NTSC)", n: 30000, d: 1001 },
  { id: "30", name: "30 fps", n: 30, d: 1 },
  { id: "50", name: "50 fps", n: 50, d: 1 },
  { id: "59.94", name: "59.94 fps", n: 60000, d: 1001 },
  { id: "60", name: "60 fps", n: 60, d: 1 },
];
export const DEFAULT_FPS = "29.97";

/** A network output's frame rate. */
export function frameRateOf(o: Pick<OutputConfig, "fps">): { id: string; name: string; n: number; d: number } {
  return FRAME_RATES.find((r) => r.id === o.fps) ?? FRAME_RATES.find((r) => r.id === DEFAULT_FPS)!;
}

/** True for outputs sent over the network (NDI or OMT) rather than shown on a display. */
export const isNetwork = (o: Pick<OutputConfig, "dest">): o is OutputConfig & { dest: NetworkDest } => o.dest !== "display";

/** "NDI" or "OMT" for a network output. */
export const networkLabel = (o: Pick<OutputConfig, "dest">): string => (o.dest === "omt" ? "OMT" : "NDI");

export const OUTPUTS_STORAGE = "stagecast.outputs";
/** Sent when the list changes, so open windows apply it at once. */
export const OUTPUTS_EVENT = "outputs-config";
export const OUTPUT_DIAG_STORAGE = "stagecast.outputDiag";
export const OUTPUT_DIAG_EVENT = "output-diagnostic";

export const RESOLUTIONS: { w: number; h: number; name: string }[] = [
  { w: 0, h: 0, name: "Match display" },
  { w: 1920, h: 1080, name: "1920 × 1080 (HD)" },
  { w: 1280, h: 720, name: "1280 × 720" },
  { w: 3840, h: 2160, name: "3840 × 2160 (4K)" },
  { w: 2560, h: 1440, name: "2560 × 1440" },
  { w: 1080, h: 1920, name: "1080 × 1920 (portrait)" },
  { w: 1024, h: 768, name: "1024 × 768 (4:3)" },
];
export const MAX_SIZE = { w: 3840, h: 2160 };
/** NDI and OMT send at least this; "Match display" doesn't apply to them. */
const NDI_DEFAULT = { w: 1920, h: 1080 };

const ALL: Record<OutputLayer, boolean> = { background: true, media: true, input: true, text: true, lowerThird: false, overlays: true, countdown: true };
const only = (...on: OutputLayer[]): Record<OutputLayer, boolean> => ({
  background: on.includes("background"),
  media: on.includes("media"),
  input: on.includes("input"),
  text: on.includes("text"),
  lowerThird: on.includes("lowerThird"),
  overlays: on.includes("overlays"),
  countdown: on.includes("countdown"),
});

type Preset = Omit<OutputConfig, "id" | "on" | "monitor" | "monitorName">;

/** Starting points for "Add output"; everything stays editable afterwards. */
export const OUTPUT_PRESETS: { id: string; name: string; make: () => Preset }[] = [
  { id: "audience", name: "Audience screen", make: () => ({ name: "Audience", dest: "display", view: "show", width: 0, height: 0, layers: { ...ALL }, behind: "black" }) },
  { id: "stage", name: "Stage display", make: () => ({ name: "Stage", dest: "display", view: "stage", width: 0, height: 0, layers: { ...ALL }, behind: "black" }) },
  { id: "key-black", name: "Lyrics key (black, for Luma Key)", make: () => ({ name: "Lyrics key", dest: "display", view: "show", width: 0, height: 0, layers: only("text"), behind: "black" }) },
  { id: "key-colour", name: "Lyrics key (key colour)", make: () => ({ name: "Lyrics on colour", dest: "display", view: "show", width: 0, height: 0, layers: only("text"), behind: "key" }) },
  { id: "stream", name: "Lower third on key colour", make: () => ({ name: "Stream", dest: "display", view: "show", width: 0, height: 0, layers: only("lowerThird"), behind: "key" }) },
  { id: "ndi-lyrics", name: "NDI · lyrics (transparent)", make: () => ({ name: "NDI Lyrics", dest: "ndi", ndiName: "Sanctuary Lyrics", view: "show", width: 1920, height: 1080, layers: only("background", "text", "overlays"), behind: "transparent" }) },
  { id: "ndi-lower", name: "NDI · lower third (transparent)", make: () => ({ name: "NDI Lower Third", dest: "ndi", ndiName: "Sanctuary Lower Third", view: "show", width: 1920, height: 1080, layers: only("lowerThird"), behind: "transparent" }) },
  { id: "ndi-program", name: "NDI · full picture with video", make: () => ({ name: "NDI Program", dest: "ndi", ndiName: "Sanctuary Program", view: "show", width: 1280, height: 720, layers: { ...ALL, lowerThird: true }, behind: "black" }) },
  { id: "placeholder", name: "Placeholder screen", make: () => ({ name: "Placeholder", dest: "display", placeholder: true, view: "show", width: 1920, height: 1080, layers: { ...ALL }, behind: "black" }) },
];

export function newOutput(presetId: string, id: string): OutputConfig {
  const p = (OUTPUT_PRESETS.find((x) => x.id === presetId) ?? OUTPUT_PRESETS[0]).make();
  return { ...p, id, on: false };
}

const clampInt = (n: unknown, lo: number, hi: number, fallback: number): number =>
  typeof n === "number" && Number.isFinite(n) ? Math.min(hi, Math.max(lo, Math.round(n))) : fallback;

const isHexColor = (s: unknown): s is string => typeof s === "string" && /^#[0-9a-f]{6}$/i.test(s);

/** Fills in and tidies one stored output, so older or hand-edited settings can't break a window. */
export function normalizeOutput(raw: Partial<OutputConfig> & { id: string }): OutputConfig {
  const dest = raw.dest === "ndi" || raw.dest === "omt" ? raw.dest : "display";
  const net = dest !== "display";
  const placeholder = dest === "display" && raw.placeholder === true;
  const layers = { ...ALL, lowerThird: false };
  for (const l of OUTPUT_LAYERS) if (typeof raw.layers?.[l.id] === "boolean") layers[l.id] = raw.layers[l.id];
  // Settings from before Video Input had its own layer: inputs went with Media.
  if (typeof raw.layers?.input !== "boolean" && typeof raw.layers?.media === "boolean") layers.input = raw.layers.media;
  let width = clampInt(raw.width, 0, MAX_SIZE.w, 0);
  let height = clampInt(raw.height, 0, MAX_SIZE.h, 0);
  if (!width || !height) [width, height] = net || placeholder ? [NDI_DEFAULT.w, NDI_DEFAULT.h] : [0, 0];
  const behind: Behind = raw.behind === "key" || (raw.behind === "transparent" && net) ? raw.behind : "black";
  const screenColor = isHexColor(raw.screenColor) ? raw.screenColor.toLowerCase() : undefined;
  const screenColorOn = raw.screenColorOn === true ? true : undefined;
  const brightness = clampInt(raw.brightness, 50, 150, 100);
  const contrast = clampInt(raw.contrast, 50, 150, 100);
  return {
    id: String(raw.id),
    name: (typeof raw.name === "string" && raw.name.trim()) || (net ? networkLabel({ dest }) : placeholder ? "Placeholder" : "Output"),
    on: placeholder ? false : raw.on === true,
    dest,
    ...(dest === "display"
      ? {
          monitor: placeholder ? -1 : clampInt(raw.monitor, -1, 64, -1),
          monitorName: !placeholder && typeof raw.monitorName === "string" ? raw.monitorName : undefined,
          windowed: raw.windowed === true,
          ...(placeholder ? { placeholder: true } : {}),
        }
      : {
          ndiName: ndiSourceName(raw.ndiName ?? raw.name ?? "Sanctuary Deck"),
          ...(raw.fps && raw.fps !== DEFAULT_FPS && FRAME_RATES.some((r) => r.id === raw.fps) ? { fps: raw.fps } : {}),
        }),
    view: raw.view === "stage" ? "stage" : "show",
    width,
    height,
    layers,
    behind,
    ...(screenColorOn ? { screenColorOn: true } : {}),
    ...(screenColor ? { screenColor } : {}),
    ...(brightness !== 100 ? { brightness } : {}),
    ...(contrast !== 100 ? { contrast } : {}),
  };
}

/** An NDI or OMT source name receivers can show: one line, at most 60 characters. */
export function ndiSourceName(s: string): string {
  return s.replace(/[\r\n\t]+/g, " ").trim().slice(0, 60) || "Sanctuary Deck";
}

/**
 * The outputs this computer had before the list existed: Audience and Stage on the displays the
 * toolbar last used (off), and the two NDI sources (on if NDI was on).
 */
export function migrateOutputs(old: { assign: Partial<Record<string, number>>; windowed: Record<string, boolean>; ndiOn: boolean }, ids: () => string): OutputConfig[] {
  const display = (preset: string, monitor: number | undefined): OutputConfig => {
    const o = newOutput(preset, ids());
    o.monitor = monitor ?? -1;
    o.windowed = monitor !== undefined && old.windowed[String(monitor)] === true;
    return o;
  };
  const ndi = (preset: string): OutputConfig => ({ ...newOutput(preset, ids()), on: old.ndiOn });
  return [display("audience", old.assign.audience), display("stage", old.assign.stage), ndi("ndi-lyrics"), ndi("ndi-lower")];
}

function readJson(key: string): unknown {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "null") as unknown;
  } catch {
    return null;
  }
}

export function loadOutputs(): OutputConfig[] {
  const raw = readJson(OUTPUTS_STORAGE);
  if (Array.isArray(raw)) {
    return raw.filter((o): o is OutputConfig => !!o && typeof o === "object" && typeof (o as OutputConfig).id === "string").map(normalizeOutput);
  }
  const assign = (readJson("stagecast.outputAssign") ?? {}) as Partial<Record<string, number>>;
  const windowed = (readJson("stagecast.windowed") ?? {}) as Record<string, boolean>;
  let ndiOn = false;
  try {
    ndiOn = localStorage.getItem("stagecast.ndi.on") === "1";
  } catch {
    /* off */
  }
  const list = migrateOutputs({ assign, windowed, ndiOn }, () => crypto.randomUUID());
  saveOutputs(list);
  return list;
}

export function saveOutputs(list: OutputConfig[]): void {
  try {
    localStorage.setItem(OUTPUTS_STORAGE, JSON.stringify(list));
  } catch {
    /* only kept until the app closes */
  }
}

/** The size a display output draws at: its own, or the display's when "Match display". */
export function outputSize(o: OutputConfig, display?: { width: number; height: number; scale: number }): { w: number; h: number } | null {
  if (o.width && o.height) return { w: o.width, h: o.height };
  return display ? { w: Math.round(display.width / display.scale), h: Math.round(display.height / display.scale) } : null;
}

/** True when an output shows a video (so NDI/OMT have to send every frame, not just changes). */
export function showsVideo(o: OutputConfig, f: { bg: { kind: string }; media?: { kind: string } | null; blackout: boolean }): boolean {
  if (o.view !== "show" || f.blackout) return false;
  return (o.layers.media && f.media?.kind === "video") || (o.layers.input && (f.media?.kind === "camera" || f.media?.kind === "feed")) || (o.layers.background && f.bg.kind === "video");
}

const INPUT_KINDS = new Set(["camera", "feed", "web", "color"]);

/** Whether these layers draw what the media layer holds: a video input needs Video Input, a picture or video needs Media. */
export function drawsMedia(L: Record<OutputLayer, boolean>, media: { kind: string } | null | undefined): boolean {
  if (!media) return L.media || L.input;
  return INPUT_KINDS.has(media.kind) ? L.input : L.media;
}

/** A readable display name: Windows' "\\.\DISPLAY2" and macOS's "Monitor #41059" say nothing to people. */
export function prettyDisplay(m: { name: string; index: number; primary: boolean }): string {
  const win = /^\\\\\.\\DISPLAY(\d+)$/i.exec(m.name);
  if (win) return `Display ${win[1]}`;
  if (!m.name || /^Monitor #\d+$/i.test(m.name)) return m.primary ? "Main display" : `Display ${m.index + 1}`;
  return m.name;
}

export interface ArrangementRect {
  index: number;
  left: number;
  top: number;
  width: number;
  height: number;
}

/**
 * Normalises physical display positions and logical sizes into 0–100% rectangles inside a miniature
 * arrangement frame (preserving aspect ratio and centering the group), for display picker thumbnails.
 */
export function monitorArrangementRects(
  monitors: { index: number; x: number; y: number; width: number; height: number; scale: number }[],
): ArrangementRect[] {
  if (!monitors.length) return [];
  const logical = monitors.map((m) => {
    const s = m.scale > 0 ? m.scale : 1;
    return {
      index: m.index,
      x: m.x / s,
      y: m.y / s,
      w: Math.max(1, m.width / s),
      h: Math.max(1, m.height / s),
    };
  });
  const minX = Math.min(...logical.map((m) => m.x));
  const minY = Math.min(...logical.map((m) => m.y));
  const maxX = Math.max(...logical.map((m) => m.x + m.w));
  const maxY = Math.max(...logical.map((m) => m.y + m.h));
  const spanW = Math.max(1, maxX - minX);
  const spanH = Math.max(1, maxY - minY);
  // Fit inside a 16:9-ish thumbnail box (width 100, height 100) with small inner margin.
  const boxAspect = 2.0;
  const groupAspect = spanW / spanH;
  let drawW = 92;
  let drawH = 84;
  if (groupAspect > boxAspect) {
    drawH = Math.max(24, (drawW * boxAspect) / groupAspect * (84 / 92));
  } else {
    drawW = Math.max(28, (drawH * groupAspect) / boxAspect * (92 / 84));
  }
  const offX = (100 - drawW) / 2;
  const offY = (100 - drawH) / 2;
  return logical.map((m) => ({
    index: m.index,
    left: Number((offX + ((m.x - minX) / spanW) * drawW).toFixed(2)),
    top: Number((offY + ((m.y - minY) / spanH) * drawH).toFixed(2)),
    width: Number(Math.max(8, (m.w / spanW) * drawW - (logical.length > 1 ? 1.5 : 0)).toFixed(2)),
    height: Number(Math.max(16, (m.h / spanH) * drawH).toFixed(2)),
  }));
}

const TEST_PATTERNS: TestPattern[] = ["off", "grid", "bars", "focus"];

export function loadOutputDiag(): OutputDiagnostics {
  const raw = readJson(OUTPUT_DIAG_STORAGE) as Partial<OutputDiagnostics> | null;
  const pattern = raw && TEST_PATTERNS.includes(raw.pattern as TestPattern) ? (raw.pattern as TestPattern) : "off";
  return { identify: raw?.identify === true, pattern };
}

export function saveOutputDiag(diag: OutputDiagnostics): void {
  try {
    localStorage.setItem(OUTPUT_DIAG_STORAGE, JSON.stringify(diag));
  } catch {
    /* session only */
  }
}

/** Which "Shows" preset a screen's layers match (Layout window), or "custom". */
export function feedPresetOf(o: OutputConfig): string {
  const L = o.layers;
  if (L.media && L.input && L.background && L.text && L.overlays && !L.lowerThird) return "audience";
  if (!L.media && !L.input && !L.background && L.text && !L.lowerThird) return "lyrics-only";
  if (!L.media && !L.input && !L.background && !L.text && L.lowerThird) return "stream";
  return "custom";
}

/** Turns on exactly the layers of a "Shows" preset. */
export function applyFeedPreset(o: OutputConfig, preset: string): void {
  const set = (...on: OutputLayer[]): void => {
    for (const l of OUTPUT_LAYERS) o.layers[l.id] = on.includes(l.id);
  };
  if (preset === "audience") set("media", "input", "background", "text", "overlays", "countdown");
  else if (preset === "lyrics-only") set("text", "overlays");
  else if (preset === "stream") set("lowerThird");
}
