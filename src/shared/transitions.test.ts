import { describe, expect, it } from "vitest";
import { easeInOut, keyframes, lookAt, lookCss, TRANSITION_KINDS } from "./transitions";

describe("lookAt", () => {
  it("starts on the old picture and ends on the new one, for every kind", () => {
    for (const { kind } of TRANSITION_KINDS) {
      if (kind === "cut") continue;
      for (const solid of [true, false]) {
        const start = lookAt(kind, 0, solid);
        const end = lookAt(kind, 1, solid);
        // At the start the new picture is out of sight: see-through, off screen, or clipped away.
        const n = start.next;
        const hidden =
          n.alpha === 0 ||
          Math.abs(n.x) >= 1 ||
          Math.abs(n.y) >= 1 ||
          (!!n.clip && ("circle" in n.clip ? n.clip.circle === 0 : n.clip.rect[0] + n.clip.rect[2] >= 1 || n.clip.rect[1] + n.clip.rect[3] >= 1));
        expect(hidden, kind).toBe(true);
        expect(start.prev.alpha, kind).toBe(1);
        // At the end the new picture is fully in place.
        const e = end.next;
        expect([e.alpha, e.x, e.y, e.scale, e.blur].map((v) => v + 0), kind).toEqual([1, 0, 0, 1, 0]);
      }
    }
  });

  it("dips through black: nothing shows halfway", () => {
    const mid = lookAt("dip", 0.5, true);
    expect(mid.prev.alpha).toBe(0);
    expect(mid.next.alpha).toBe(0);
  });

  it("keeps a solid old layer under a fade but fades see-through text out", () => {
    expect(lookAt("fade", 0.5, true).prev.alpha).toBe(1);
    expect(lookAt("fade", 0.5, false).prev.alpha).toBe(0.5);
  });

  it("moves both pictures together when pushing", () => {
    const { prev, next } = lookAt("push-left", 0.25, true);
    expect(prev.x).toBeCloseTo(-0.25);
    expect(next.x).toBeCloseTo(0.75);
  });

  it("wipes with a shared edge between the old and new picture", () => {
    const { prev, next } = lookAt("wipe-left", 0.3, true);
    expect(next.clip).toEqual({ rect: [0, 0, 0, 0.7] });
    expect(prev.clip).toEqual({ rect: [0, 0.3, 0, 0] });
  });
});

describe("css", () => {
  it("turns a look into opacity, transform, blur and clip", () => {
    const k = lookCss({ alpha: 0.5, x: 0.1, y: 0, scale: 1.2, blur: 10.8, clip: { rect: [0, 0.5, 0, 0] } }, 540);
    expect(k).toEqual({ opacity: 0.5, transform: "translate(10%, 0%) scale(1.2)", filter: "blur(5.40px)", clipPath: "inset(0% 50% 0% 0%)" });
  });

  it("samples keyframes from 0 to 1 with the same properties throughout", () => {
    const frames = keyframes("blur", "next", true, 1080);
    expect(frames[0].offset).toBe(0);
    expect(frames[frames.length - 1].offset).toBe(1);
    expect(frames.every((f) => typeof f.filter === "string")).toBe(true);
  });

  it("eases in and out", () => {
    expect(easeInOut(0)).toBeCloseTo(0);
    expect(easeInOut(1)).toBeCloseTo(1);
    expect(easeInOut(0.5)).toBeCloseTo(0.5);
    expect(easeInOut(0.1)).toBeLessThan(0.1);
  });
});
