// Slide, background and media transitions. Each one is described once, as where the old and the
// new picture sit at a moment `t` (0 → 1); the screens turn that into an animation and NDI draws it.

export type TransitionKind =
  | "cut"
  | "fade"
  | "dip"
  | "blur"
  | "push-left"
  | "push-right"
  | "push-up"
  | "push-down"
  | "cover-left"
  | "cover-right"
  | "cover-up"
  | "cover-down"
  | "wipe-left"
  | "wipe-right"
  | "wipe-up"
  | "wipe-down"
  | "split"
  | "split-v"
  | "iris"
  | "zoom-in"
  | "zoom-out";

export const TRANSITION_KINDS: { kind: TransitionKind; name: string; group: string }[] = [
  { kind: "cut", name: "Cut", group: "Basic" },
  { kind: "fade", name: "Fade", group: "Basic" },
  { kind: "dip", name: "Dip to black", group: "Basic" },
  { kind: "blur", name: "Blur", group: "Basic" },
  { kind: "push-left", name: "Push left", group: "Push" },
  { kind: "push-right", name: "Push right", group: "Push" },
  { kind: "push-up", name: "Push up", group: "Push" },
  { kind: "push-down", name: "Push down", group: "Push" },
  { kind: "cover-left", name: "Slide in from right", group: "Slide in" },
  { kind: "cover-right", name: "Slide in from left", group: "Slide in" },
  { kind: "cover-up", name: "Slide in from bottom", group: "Slide in" },
  { kind: "cover-down", name: "Slide in from top", group: "Slide in" },
  { kind: "wipe-left", name: "Wipe left", group: "Wipe" },
  { kind: "wipe-right", name: "Wipe right", group: "Wipe" },
  { kind: "wipe-up", name: "Wipe up", group: "Wipe" },
  { kind: "wipe-down", name: "Wipe down", group: "Wipe" },
  { kind: "split", name: "Split open", group: "Shape" },
  { kind: "split-v", name: "Split open (vertical)", group: "Shape" },
  { kind: "iris", name: "Circle", group: "Shape" },
  { kind: "zoom-in", name: "Zoom in", group: "Zoom" },
  { kind: "zoom-out", name: "Zoom out", group: "Zoom" },
];

export const isTransitionKind = (k: unknown): k is TransitionKind => TRANSITION_KINDS.some((t) => t.kind === k);

/** Insets as fractions of the height/width (top, right, bottom, left), or a circle whose radius is a fraction of diagonal / √2, as CSS `circle(%)` measures it. */
export type Clip = { rect: [number, number, number, number] } | { circle: number };

/** Where one picture sits: x/y move it by fractions of its size; blur is in pixels at 1080 lines. */
export interface Look {
  alpha: number;
  x: number;
  y: number;
  scale: number;
  blur: number;
  clip?: Clip;
}

const still = (alpha = 1): Look => ({ alpha, x: 0, y: 0, scale: 1, blur: 0 });

/** Gentle start and end; the screens use the same curve (EASING_CSS). */
export const easeInOut = (t: number): number => -(Math.cos(Math.PI * Math.min(1, Math.max(0, t))) - 1) / 2;
export const EASING_CSS = "cubic-bezier(0.37, 0, 0.63, 1)";

/**
 * The old (`prev`) and new (`next`) picture at `t` (already eased). `solid` is for layers that
 * fill the screen (backgrounds, media): the old one can stay put while the new one covers it.
 * Text is see-through, so there the old one has to go away by itself.
 */
export function lookAt(kind: TransitionKind, t: number, solid: boolean): { prev: Look; next: Look } {
  const u = 1 - t;
  const stay = still(solid ? 1 : u);
  const slide = (dx: number, dy: number) => ({ prev: stay, next: { ...still(), x: dx * u, y: dy * u } });
  const push = (dx: number, dy: number) => ({ prev: { ...still(), x: -dx * t, y: -dy * t }, next: { ...still(), x: dx * u, y: dy * u } });
  // A wipe shows the new picture on one side of a moving edge and the old one on the other.
  const wipe = (next: Clip, prev: Clip) => ({ prev: { ...still(), clip: prev }, next: { ...still(), clip: next } });
  switch (kind) {
    case "cut":
      return { prev: still(0), next: still() };
    case "fade":
      return { prev: stay, next: still(t) };
    case "dip":
      return { prev: still(Math.max(0, 1 - 2 * t)), next: still(Math.max(0, 2 * t - 1)) };
    case "blur":
      return { prev: { ...still(u), blur: 24 * t }, next: { ...still(t), blur: 24 * u } };
    case "push-left":
      return push(1, 0);
    case "push-right":
      return push(-1, 0);
    case "push-up":
      return push(0, 1);
    case "push-down":
      return push(0, -1);
    case "cover-left":
      return slide(1, 0);
    case "cover-right":
      return slide(-1, 0);
    case "cover-up":
      return slide(0, 1);
    case "cover-down":
      return slide(0, -1);
    case "wipe-left":
      return wipe({ rect: [0, 0, 0, u] }, { rect: [0, t, 0, 0] });
    case "wipe-right":
      return wipe({ rect: [0, u, 0, 0] }, { rect: [0, 0, 0, t] });
    case "wipe-up":
      return wipe({ rect: [u, 0, 0, 0] }, { rect: [0, 0, t, 0] });
    case "wipe-down":
      return wipe({ rect: [0, 0, u, 0] }, { rect: [t, 0, 0, 0] });
    case "split":
      return { prev: stay, next: { ...still(), clip: { rect: [0, u / 2, 0, u / 2] } } };
    case "split-v":
      return { prev: stay, next: { ...still(), clip: { rect: [u / 2, 0, u / 2, 0] } } };
    case "iris":
      // 0.72 of the CSS reference radius reaches the corners.
      return { prev: stay, next: { ...still(), clip: { circle: 0.72 * t } } };
    case "zoom-in":
      return { prev: { ...still(u), scale: 1 + 0.15 * t }, next: { ...still(t), scale: 1 - 0.15 * u } };
    case "zoom-out":
      return { prev: { ...still(u), scale: 1 - 0.15 * t }, next: { ...still(t), scale: 1 + 0.15 * u } };
  }
}

const pct = (n: number): string => `${+(n * 100).toFixed(3)}%`;

/** A Look as CSS, for an element `height` pixels tall. */
export function lookCss(l: Look, height: number): Keyframe {
  const k: Keyframe = { opacity: l.alpha, transform: `translate(${pct(l.x)}, ${pct(l.y)}) scale(${l.scale})` };
  if (l.blur) k.filter = `blur(${((l.blur * height) / 1080).toFixed(2)}px)`;
  if (l.clip) k.clipPath = "circle" in l.clip ? `circle(${pct(l.clip.circle)} at 50% 50%)` : `inset(${l.clip.rect.map(pct).join(" ")})`;
  return k;
}

/** Keyframes for one side of a transition, sampled finely enough that "dip" keeps its black middle. */
export function keyframes(kind: TransitionKind, side: "prev" | "next", solid: boolean, height: number): Keyframe[] {
  const steps = 10;
  const frames: Keyframe[] = [];
  for (let i = 0; i <= steps; i++) {
    const k = lookCss(lookAt(kind, i / steps, solid)[side], height);
    if (kind === "blur" && !k.filter) k.filter = "blur(0px)";
    frames.push({ ...k, offset: i / steps });
  }
  return frames;
}

/** Draws `src` on `ctx` where `l` places it (for NDI, which has no CSS). */
export function drawLook(ctx: CanvasRenderingContext2D, src: CanvasImageSource, l: Look, w: number, h: number): void {
  if (l.alpha <= 0) return;
  ctx.save();
  ctx.globalAlpha = Math.min(1, l.alpha);
  if (l.clip) {
    ctx.beginPath();
    if ("circle" in l.clip) ctx.arc(w / 2, h / 2, (l.clip.circle * Math.hypot(w, h)) / Math.SQRT2, 0, Math.PI * 2);
    else {
      const [top, right, bottom, left] = l.clip.rect;
      ctx.rect(left * w, top * h, Math.max(0, w * (1 - left - right)), Math.max(0, h * (1 - top - bottom)));
    }
    ctx.clip();
  }
  if (l.blur > 0) ctx.filter = `blur(${((l.blur * h) / 1080).toFixed(2)}px)`;
  ctx.translate(w / 2 + l.x * w, h / 2 + l.y * h);
  ctx.scale(l.scale, l.scale);
  ctx.drawImage(src, -w / 2, -h / 2, w, h);
  ctx.restore();
}
