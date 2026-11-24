import { describe, expect, it } from "vitest";
import { nextPos, playOrder, prevPos, removeTrack } from "./music";

describe("playOrder", () => {
  it("plays in order from the chosen track, wrapping round", () => {
    expect(playOrder(4, 2, false)).toEqual([2, 3, 0, 1]);
  });

  it("shuffles with the chosen track first and every track once", () => {
    let seed = 0.3;
    const random = () => (seed = (seed * 9301 + 0.49297) % 1);
    const order = playOrder(5, 3, true, random);
    expect(order[0]).toBe(3);
    expect([...order].sort()).toEqual([0, 1, 2, 3, 4]);
  });

  it("is empty for an empty playlist", () => {
    expect(playOrder(0, 0, true)).toEqual([]);
  });
});

describe("nextPos / prevPos", () => {
  it("stops at the end without loop and wraps with it", () => {
    expect(nextPos([0, 1, 2], 2, false)).toBeNull();
    expect(nextPos([0, 1, 2], 2, true)).toBe(0);
    expect(nextPos([0, 1, 2], 0, false)).toBe(1);
  });

  it("goes back, and wraps to the last track only with loop", () => {
    expect(prevPos([0, 1, 2], 0, false)).toBe(0);
    expect(prevPos([0, 1, 2], 0, true)).toBe(2);
    expect(prevPos([0, 1, 2], 2, false)).toBe(1);
  });
});

describe("removeTrack", () => {
  it("keeps the current track when another one is removed", () => {
    expect(removeTrack(["a", "b", "c"], 0, 2)).toEqual({ trackIds: ["b", "c"], current: 1 });
  });

  it("reports when the current track itself is removed", () => {
    expect(removeTrack(["a", "b", "c"], 1, 1)).toEqual({ trackIds: ["a", "c"], current: -1 });
  });
});
