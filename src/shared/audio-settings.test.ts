import { beforeEach, describe, expect, it } from "vitest";
import { AUDIO_INPUTS_STORAGE, AUDIO_OUTPUT_STORAGE, clampDelay, clampGain, inputSettings, loadAudioInputs, loadAudioOutput, meterPercent, outputArgs } from "./audio-settings";

const store = new Map<string, string>();
beforeEach(() => {
  store.clear();
  globalThis.localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  } as Storage;
});

describe("audio settings", () => {
  it("keeps values in range", () => {
    expect(clampDelay(5000)).toBe(2000);
    expect(clampDelay(-5)).toBe(0);
    expect(clampDelay("abc")).toBe(0);
    expect(clampGain(40)).toBe(30);
    expect(clampGain(-3.24)).toBe(-3.2);
  });

  it("reads the output with defaults and cleans bad values", () => {
    expect(loadAudioOutput()).toEqual({ volume: 100, delayMs: 0 });
    store.set(AUDIO_OUTPUT_STORAGE, JSON.stringify({ volume: 250, delayMs: 85.4 }));
    expect(loadAudioOutput()).toEqual({ volume: 100, delayMs: 85 });
    expect(outputArgs({ volume: 50, delayMs: 80 })).toEqual({ volume: 0.5, delayMs: 80 });
  });

  it("reads each input by name", () => {
    store.set(AUDIO_INPUTS_STORAGE, JSON.stringify({ Desk: { gainDb: 6, delayMs: 120 }, Bad: null }));
    expect(loadAudioInputs()).toEqual({ Desk: { gainDb: 6, delayMs: 120 }, Bad: { gainDb: 0, delayMs: 0 } });
    expect(inputSettings("Desk")).toEqual({ gainDb: 6, delayMs: 120 });
    expect(inputSettings("Unknown")).toEqual({ gainDb: 0, delayMs: 0 });
  });

  it("maps levels onto the meter", () => {
    expect(meterPercent(-90)).toBe(0);
    expect(meterPercent(-12)).toBe(80);
    expect(meterPercent(3)).toBe(100);
  });
});
