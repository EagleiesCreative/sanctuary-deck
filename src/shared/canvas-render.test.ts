import { describe, expect, it } from "vitest";
import { boxRect, coverRect, fitSize, overlayRect, wrapLines } from "./canvas-render";

// A fake font: every character is 10 px wide at size 10 px (width scales with the font size).
const measure = (s: string) => s.length * 10;
const measureAt = (px: number) => (s: string) => s.length * px;

describe("wrapLines", () => {
  it("wraps by words at the width", () => {
    expect(wrapLines("aaa bbb ccc", 70, measure)).toEqual(["aaa bbb", "ccc"]);
  });

  it("breaks a word longer than the line by characters", () => {
    expect(wrapLines("abcdefghij", 40, measure)).toEqual(["abcd", "efgh", "ij"]);
    expect(wrapLines("hi abcdefgh", 40, measure)).toEqual(["hi", "abcd", "efgh"]);
  });

  it("keeps line breaks and blank lines", () => {
    expect(wrapLines("a\n\nb", 100, measure)).toEqual(["a", "", "b"]);
  });

  it("gives one empty line for empty text", () => {
    expect(wrapLines("", 100, measure)).toEqual([""]);
  });
});

describe("fitSize", () => {
  it("keeps the size when the text fits", () => {
    const r = fitSize("short", 10, { w: 1000, h: 1000 }, 1000, 1, measureAt);
    expect(r.size).toBe(10);
    expect(r.lines).toEqual(["short"]);
  });

  it("shrinks in 0.5 steps until the lines fit the box height", () => {
    // At 10% of 1000 px = 100 px per line, 3 lines need 300 px; the box is 250 px high.
    const r = fitSize("a\nb\nc", 10, { w: 1000, h: 250 }, 1000, 1, measureAt);
    expect(r.size).toBe(8);
    expect(r.lines.length * (r.size / 100) * 1000).toBeLessThanOrEqual(250);
  });

  it("never goes below 2", () => {
    expect(fitSize("a\nb\nc\nd", 10, { w: 1000, h: 1 }, 1000, 1, measureAt).size).toBe(2);
  });
});

describe("boxRect", () => {
  it("uses 6% margins by default", () => {
    expect(boxRect(undefined, false, 1000, 1000)).toEqual({ x: 60, y: 60, w: 880, h: 880 });
  });

  it("leaves 15% at the bottom for a footer", () => {
    expect(boxRect(undefined, true, 1000, 1000)).toEqual({ x: 60, y: 60, w: 880, h: 790 });
  });

  it("uses a custom frame exactly", () => {
    expect(boxRect({ x: 10, y: 20, w: 50, h: 25 }, true, 1920, 1080)).toEqual({ x: 192, y: 216, w: 960, h: 270 });
  });
});

describe("coverRect", () => {
  it("fills the height and crops the sides of a wide image", () => {
    const r = coverRect(4000, 1000, 1920, 1080);
    expect(r.h).toBe(1080);
    expect(r.w).toBe(4320);
    expect(r.x).toBe(-1200);
    expect(r.y).toBe(0);
  });

  it("fills the width and crops the top and bottom of a tall image", () => {
    const r = coverRect(1000, 2000, 1920, 1080);
    expect(r.w).toBe(1920);
    expect(r.h).toBe(3840);
    expect(r.y).toBe(-1380);
  });
});

describe("overlayRect", () => {
  it("puts a corner logo 3% in from the edges at its width", () => {
    const r = overlayRect("tr", 12, 400, 200, 1920, 1080);
    expect(r.w).toBeCloseTo(230.4);
    expect(r.h).toBeCloseTo(115.2);
    expect(r.x).toBeCloseTo(1920 - 57.6 - 230.4);
    expect(r.y).toBeCloseTo(32.4);
  });

  it("puts bottom-left against the bottom and left margins", () => {
    const r = overlayRect("bl", 10, 100, 100, 1000, 1000);
    expect(r).toEqual({ x: 30, y: 1000 - 30 - 100, w: 100, h: 100 });
  });

  it("fits a full-frame overlay inside the frame", () => {
    const r = overlayRect("full", 50, 1000, 1000, 1920, 1080);
    expect(r).toEqual({ x: 420, y: 0, w: 1080, h: 1080 });
  });
});
