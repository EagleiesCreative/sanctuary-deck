import { describe, expect, it } from "vitest";
import { advanceSeconds, nextAuto } from "./advance";

describe("nextAuto", () => {
  it("steps to the next slide", () => {
    expect(nextAuto(0, 3, false)).toBe(1);
  });

  it("goes back to the first slide at the end when looping", () => {
    expect(nextAuto(2, 3, true)).toBe(0);
  });

  it("stops at the end when not looping", () => {
    expect(nextAuto(2, 3, false)).toBeNull();
  });

  it("never loops a single slide", () => {
    expect(nextAuto(0, 1, true)).toBeNull();
  });
});

describe("advanceSeconds", () => {
  it("treats empty and zero as off", () => {
    expect(advanceSeconds("")).toBeNull();
    expect(advanceSeconds("0")).toBeNull();
  });

  it("rounds and keeps at least 2 seconds", () => {
    expect(advanceSeconds("7.6")).toBe(8);
    expect(advanceSeconds("1")).toBe(2);
  });
});
