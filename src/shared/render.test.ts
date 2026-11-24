import { describe, expect, it } from "vitest";
import { clockPosition } from "./render";

describe("clockPosition", () => {
  const start = 1_000_000;

  it("is the time since the start", () => {
    expect(clockPosition({ start }, 30, start + 12_500)).toBe(12.5);
  });

  it("wraps a looping video by its length", () => {
    expect(clockPosition({ start, loop: true }, 30, start + 35_000)).toBe(5);
  });

  it("holds the last frame of a video that plays once", () => {
    expect(clockPosition({ start }, 30, start + 45_000)).toBe(30);
  });

  it("uses the paused position, kept inside the video", () => {
    expect(clockPosition({ start, pausedAt: 7 }, 30, start + 99_000)).toBe(7);
    expect(clockPosition({ pausedAt: 40 }, 30)).toBe(30);
  });

  it("starts a resumed video part-way (start set in the past)", () => {
    const now = 5_000_000;
    expect(clockPosition({ start: now - 12_000 }, 30, now)).toBe(12);
  });

  it("is unknown until the length or clock is known", () => {
    expect(clockPosition({ start }, NaN, start)).toBeNull();
    expect(clockPosition({}, 30, start)).toBeNull();
  });
});
