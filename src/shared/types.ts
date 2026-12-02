import type { TransitionKind } from "./transitions";
export type Role = "audience" | "stage" | "stream" | "key" | "chroma";

export type Background =
  | { kind: "color"; value: string }
  | { kind: "image"; path: string }
  | { kind: "video"; path: string }
  /** No background: black on window outputs, real alpha on NDI, a grey checkerboard in the operator. */
  | { kind: "transparent" };

export interface Slide {
  id: string;
  label: string;
  text: string;
  /** Small line under the text, e.g. a scripture reference. */
  footer?: string;
  /** Overrides the presentation background for this slide (e.g. a picture from an imported deck). */
  bg?: Background;
  /** Where the main text sits; missing = the standard margins. */
  frame?: BoxFrame;
  /** Other objects on this slide (text boxes, shapes, pictures), bottom to top, each placed and styled on its own. */
  boxes?: TextBox[];
  /** How many of `boxes` sit under the main text; missing = 0 (the main text is at the bottom). */
  textBelow?: number;
  /** Rotation, opacity, fill and the like for the main text's box. */
  textLook?: ObjectLook;
  /** Text preset this slide follows (overrides the presentation's preset). */
  presetId?: string;
  /** Text style overrides for this slide only, layered over its preset. */
  style?: Partial<Theme>;
  /** A sound or backing track that starts when this slide goes live (on the Cue channel). */
  audio?: SlideAudio;
  /**
   * A picture, video or video input for the media layer while this slide is live (this slide
   * and the next slides until one has its own: see mediaCueAt).
   */
  media?: SlideMedia;
}

export interface SlideMedia {
  /** The media library item it came from, when there is one. */
  id?: string;
  /** "input": a live video input (camera, screen, NDI, web page…); `path` is its id in loadInputs(). */
  kind: "image" | "video" | "input";
  path: string;
  name: string;
}

export interface SlideAudio {
  path: string;
  name: string;
  /** 0–1; missing = full volume. */
  volume?: number;
  loop?: boolean;
  /** Fade out the walk-in music when this audio starts. */
  fadeMusic?: boolean;
}

/** A rectangle on the slide, in % of the slide's width (x, w) and height (y, h). */
export interface BoxFrame {
  x: number;
  y: number;
  w: number;
  h: number;
}

export const DEFAULT_FRAME: BoxFrame = { x: 6, y: 6, w: 88, h: 88 };

/** What a slide object is. Older slides have no kind: their objects are text boxes. */
export type ObjectKind = "text" | "rect" | "ellipse" | "image";

/** How any slide object looks beyond its words. Lengths are % of the screen height. */
export interface ObjectLook {
  /** Degrees, clockwise. */
  rotate?: number;
  flipH?: boolean;
  flipV?: boolean;
  /** 0 to 1; missing = 1. */
  opacity?: number;
  /** Shapes: their colour. Text boxes and pictures: a panel behind them. */
  fill?: string;
  stroke?: { color: string; width: number };
  /** Corner rounding (rectangles, text panels, pictures). */
  radius?: number;
  /** A soft shadow under the object. */
  shadow?: boolean;
  /** Kept on the slide but not shown. */
  hidden?: boolean;
}

/** A freely placed object on a slide: a text box, a shape or a picture. Its text style is layered over the slide's. */
export interface TextBox extends ObjectLook {
  id: string;
  kind?: ObjectKind;
  /** What the Objects list calls it; missing = a name from its kind or text. */
  name?: string;
  text: string;
  frame: BoxFrame;
  style?: Partial<Theme>;
  /** Pictures: the file. */
  path?: string;
  /**
   * Text boxes: the variable it stands for ("Worship leader"). It shows the playlist's value for that
   * name (Playlist ▸ Variables…), or its own text when the playlist has none.
   */
  variable?: string;
}

/** A slide object as the outputs get it: its text style already resolved. */
export interface FrameObject extends ObjectLook {
  kind: ObjectKind;
  text: string;
  frame: BoxFrame;
  theme: Theme;
  path?: string;
}

/** A named, reusable text style. Slides and presentations link to it by id, so editing it updates them all. */
export interface TextPreset {
  id: string;
  name: string;
  style: Theme;
  /** Where the slide text sits (% of the slide); none = the standard place. Applying the preset moves it there. */
  frame?: BoxFrame;
  /** Variable text boxes (worship leader, copyright…) that applying the preset, or importing with it, puts on each slide. */
  boxes?: TextBox[];
}

/**
 * Anything that can sit in the playlist. Scripture and media items are generated
 * on demand and hidden from the song library.
 */
export interface Song {
  id: string;
  kind?: "song" | "scripture" | "media" | "audio";
  title: string;
  author: string;
  slides: Slide[];
  bg?: Background;
  /** Text preset the whole presentation follows. */
  presetId?: string;
  /** Text style overrides for this presentation; anything missing falls back to its preset, then the global theme. */
  style?: Partial<Theme>;
  /** For kind "media" and "audio": the media-library item this was created from. */
  mediaId?: string;
  /** Announcement loop: step to the next slide every `seconds`; `loop` starts again after the last. */
  advance?: { seconds: number; loop: boolean };
  /** Songs: the library folder it's filed in ("Hymns"); none = not in a folder. */
  folder?: string;
}

export interface MediaItem {
  id: string;
  kind: "image" | "video" | "audio";
  path: string;
  name: string;
  /** Videos: play once and stop instead of looping (missing = loop). */
  once?: boolean;
}

/**
 * Where a playing video is: it started (position 0) at `start` (epoch ms), or it is paused at
 * `pausedAt` seconds. Every window and the sound follow the same clock.
 */
export interface MediaClock {
  start?: number;
  pausedAt?: number;
  /** Loops at the end; otherwise it holds the last frame. */
  loop?: boolean;
}

/**
 * What the media layer shows. `path` is the file for a picture or video; for live inputs it is a
 * camera's device id, a feed id ("screen:1", "window:4021", "ndi:…"), a web address, or a colour.
 */
export interface MediaView extends MediaClock {
  kind: "image" | "video" | "camera" | "feed" | "web" | "color";
  path: string;
  /** Live inputs: the input's name. */
  label?: string;
}

/** A playlist entry is either a presentation (songId) or a coloured section header. */
export interface PlaylistItem {
  id: string;
  songId?: string;
  header?: { title: string; color: string };
  /** A macro that runs when this item goes live from another item. */
  macroId?: string;
}

/** One running order, e.g. "1 Dec Morning". The library keeps several; each computer picks one to show. */
export interface Service {
  id: string;
  name: string;
  /** ISO date (yyyy-mm-dd), used to sort services and pick the next one. */
  date?: string;
  items: PlaylistItem[];
  /** Values for the variable text boxes its slides use, by variable name (see shared/variables.ts). */
  variables?: Record<string, string>;
  /** Epoch ms of the last change to its items or name. */
  updatedAt: number;
}

/** A walk-in (or walk-out) music playlist; tracks are audio items in the media library. */
export interface MusicPlaylist {
  id: string;
  name: string;
  trackIds: string[];
  shuffle: boolean;
  loop: boolean;
  /** Fade used by Stop and by macros. */
  fadeMs: number;
}

export type OverlayPosition = "tl" | "tr" | "bl" | "br" | "center" | "full";

/** A picture (logo, social handle) shown over the audience screen and NDI, independent of slides. */
export interface Overlay {
  id: string;
  name: string;
  path: string;
  position: OverlayPosition;
  /** Width as % of the output width (ignored for "full"). */
  size: number;
  /** 0–1. */
  opacity: number;
}

/** An overlay as outputs draw it. */
export type OverlayView = Pick<Overlay, "path" | "position" | "size" | "opacity">;

/** One step of a macro. */
export type MacroAction =
  | { do: "music"; op: "play" | "stop"; playlistId?: string }
  | { do: "countdown"; id: string; op: "start" | "pause" | "reset" }
  | { do: "overlay"; id: string; on: boolean }
  | { do: "lowerThird"; on: boolean }
  | { do: "message"; text: string }
  | { do: "clear"; what: "slide" | "props" | "all" }
  | { do: "blackout"; on: boolean }
  | { do: "goLive"; itemId: string }
  | { do: "stopCue" };

/** A named button that runs several actions at once. */
export interface Macro {
  id: string;
  name: string;
  color: string;
  actions: MacroAction[];
}

export const SECTION_COLORS = ["#6b6a2f", "#2f6b45", "#2b5ea8", "#7b3f35", "#5d4682", "#555560"] as const;

export interface Theme {
  font: string;
  /** Maximum text height as a percentage of the output height (vh). */
  size: number;
  color: string;
  shadow: boolean;
  align: "center" | "left" | "right";
  /** Where the text block sits vertically on the slide. */
  valign: "top" | "middle" | "bottom";
  bold: boolean;
  italic: boolean;
  upper: boolean;
  /** Line spacing as a multiple of the font size. */
  lineHeight: number;
  /** Letter spacing in em. */
  tracking: number;
  /** Outline thickness as % of the output height (0 = none). */
  outline: number;
  outlineColor: string;
}

export interface LowerThird {
  text: string;
  sub: string;
  visible: boolean;
}

export interface TimerState {
  running: boolean;
  /** Epoch ms when the countdown reaches zero (used while running). */
  endsAt: number;
  /** Remaining ms (used while stopped). */
  remainingMs: number;
}

/** A named countdown in the Timers panel. It counts down for a while, or until a clock time. */
export interface Countdown {
  id: string;
  name: string;
  mode: "duration" | "until";
  /** Length of a "duration" countdown. */
  durationMs: number;
  /** Clock time an "until" countdown runs to, "HH:MM". */
  untilTime: string;
  running: boolean;
  /** Epoch ms when it reaches zero (used while running). */
  endsAt: number;
  /** Remaining ms (used while stopped). */
  remainingMs: number;
  onStage: boolean;
  onAudience: boolean;
}

/** A countdown as an output shows it. */
export type NamedTimer = TimerState & { name: string };

/** Everything an output window needs to draw itself. Outputs are stateless. */
export interface Frame {
  songTitle: string;
  label: string;
  text: string;
  footer: string;
  nextText: string;
  bg: Background;
  /**
   * When the live video background started (epoch ms). Every window seeks its own copy of the video
   * to match, and the video's sound starts at the same moment, so picture and sound stay together.
   */
  bgStart?: number;
  /** The media layer: a picture or video under the slides (the slide's own background covers it). */
  media?: MediaView | null;
  /** Transition length for slides, backgrounds, media and blackout; 0 = cut. */
  transitionMs?: number;
  /** How slides, backgrounds and media change (blackout always fades); default fade. */
  transition?: TransitionKind;
  blackout: boolean;
  clearText: boolean;
  lowerThird: LowerThird;
  /** The first countdown shown on the stage display, if any. */
  stageTimer: NamedTimer | null;
  /** The first countdown shown on the audience screen (a small corner badge), if any. */
  audienceTimer: NamedTimer | null;
  /** Overlays switched on, drawn over the slide on Audience and NDI (never on key outputs). */
  overlays: OverlayView[];
  message: string;
  theme: Theme;
  /** Position of the main text; missing = standard margins. */
  textFrame?: BoxFrame;
  /** The slide's other objects, bottom to top, their text style already resolved. */
  boxes?: FrameObject[];
  /** How many of `boxes` sit under the main text. */
  textBelow?: number;
  /** Rotation, opacity, fill and the like for the main text's box. */
  textLook?: ObjectLook;
}

/** What the stage display shows; picked in Preferences ▸ Displays and used by every stage output. */
export type StageLayout = "lyrics-next" | "lyrics" | "next-large" | "clock-timer";

export const STAGE_LAYOUTS: { id: StageLayout; name: string }[] = [
  { id: "lyrics-next", name: "Lyrics + Next" },
  { id: "lyrics", name: "Lyrics only" },
  { id: "next-large", name: "Next line large" },
  { id: "clock-timer", name: "Clock & timer" },
];

export interface MonitorInfo {
  index: number;
  name: string;
  width: number;
  height: number;
  x: number;
  y: number;
  scale: number;
  primary: boolean;
}

export interface OutputInfo {
  label: string;
  monitor_index: number;
  role: Role;
  /** The outputs-list entry the window shows (see shared/outputs.ts). */
  out?: string | null;
}

/**
 * A slide with no background of its own. Transparent looks exactly like black on window outputs
 * and in the Audience view, but stays see-through on NDI, so a cleared screen keys out cleanly.
 */
export const DEFAULT_BG: Background = { kind: "transparent" };
/** New lyrics start transparent, so they key over a camera on NDI with no setup. */
export const LYRICS_BG: Background = { kind: "transparent" };

export const isTransparent = (bg: Background | undefined): boolean => bg?.kind === "transparent";

export const DEFAULT_THEME: Theme = {
  font: "Segoe UI, Arial, sans-serif",
  size: 14,
  color: "#ffffff",
  shadow: true,
  align: "center",
  valign: "middle",
  bold: false,
  italic: false,
  upper: false,
  lineHeight: 1.18,
  tracking: 0,
  outline: 0,
  outlineColor: "#000000",
};

const preset = (id: string, name: string, style: Partial<Theme>): TextPreset => ({ id, name, style: { ...DEFAULT_THEME, ...style } });

/** Starting presets; the user can change, rename or delete any of them. */
export const DEFAULT_PRESETS: TextPreset[] = [
  preset("lyrics", "Lyrics", {}),
  preset("lyrics-lower", "Lyrics Lower", { size: 8, valign: "bottom", outline: 0.25 }),
  preset("title", "Title", { size: 22, bold: true, upper: true, tracking: 0.04, font: "Helvetica Neue, Helvetica, Arial, sans-serif" }),
  preset("scripture", "Scripture", { font: "Georgia, serif", size: 9, align: "left", lineHeight: 1.35 }),
  preset("captions", "Captions", { size: 6, valign: "bottom", shadow: false, outline: 0.3 }),
  preset("announcement", "Announcement", { font: "Helvetica Neue, Helvetica, Arial, sans-serif", size: 10, align: "left", valign: "top", lineHeight: 1.3 }),
];
