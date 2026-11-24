import { describe, expect, it } from "vitest";
import { countdownRemaining, newCountdown, pauseCountdown, resetCountdown, startCountdown, untilEndsAt } from "./countdown";

const at = (h: number, m: number): number => new Date(2026, 10, 29, h, m, 0, 0).getTime();

describe("untilEndsAt", () => {
  it("aims at today when the time is still ahead", () => {
    expect(untilEndsAt("10:00", at(9, 55)) - at(9, 55)).toBe(5 * 60_000);
  });

  it("aims at tomorrow when the time has passed", () => {
    expect(untilEndsAt("10:00", at(10, 5)) - at(10, 5)).toBe((23 * 60 + 55) * 60_000);
  });
});

describe("countdowns", () => {
  it("starts, pauses and resumes without losing time", () => {
    let c = startCountdown(newCountdown("a"), 0);
    expect(countdownRemaining(c, 30_000)).toBe(4.5 * 60_000);
    c = pauseCountdown(c, 30_000);
    expect(countdownRemaining(c, 999_999)).toBe(4.5 * 60_000);
    c = startCountdown(c, 100_000);
    expect(countdownRemaining(c, 100_000)).toBe(4.5 * 60_000);
  });

  it("goes negative after the end", () => {
    const c = startCountdown(newCountdown("a"), 0);
    expect(countdownRemaining(c, 6 * 60_000)).toBe(-60_000);
  });

  it("resets to the full duration", () => {
    const c = resetCountdown(pauseCountdown(startCountdown(newCountdown("a"), 0), 10_000), 10_000);
    expect(c.running).toBe(false);
    expect(c.remainingMs).toBe(5 * 60_000);
  });

  it("counts down to a clock time", () => {
    const c = startCountdown({ ...newCountdown("a"), mode: "until", untilTime: "10:00" }, at(9, 55));
    expect(countdownRemaining(c, at(9, 56))).toBe(4 * 60_000);
  });
});
