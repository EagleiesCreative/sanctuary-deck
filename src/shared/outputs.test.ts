import { describe, expect, it } from "vitest";
import { applyFeedPreset, drawsMedia, feedPresetOf, frameRateOf, isNetwork, migrateOutputs, monitorArrangementRects, ndiSourceName, networkLabel, newOutput, normalizeOutput, outputSize, showsVideo } from "./outputs";

describe("outputs", () => {
  it("brings the old Audience/Stage displays and NDI switch into the list", () => {
    let n = 0;
    const list = migrateOutputs({ assign: { audience: 1, stage: 2 }, windowed: { "2": true }, ndiOn: true }, () => `o${n++}`);
    expect(list.map((o) => [o.name, o.dest, o.monitor ?? o.ndiName, o.on])).toEqual([
      ["Audience", "display", 1, false],
      ["Stage", "display", 2, false],
      ["NDI Lyrics", "ndi", "Sanctuary Lyrics", true],
      ["NDI Lower Third", "ndi", "Sanctuary Lower Third", true],
    ]);
    expect(list[1].view).toBe("stage");
    expect(list[1].windowed).toBe(true);
    // The NDI lyrics source keeps what it sent before: background, text and logos, see-through.
    expect(list[2].layers).toMatchObject({ background: true, text: true, overlays: true, media: false, lowerThird: false });
    expect(list[2].behind).toBe("transparent");
  });

  it("tidies stored settings", () => {
    const o = normalizeOutput({ id: "x", dest: "display", width: 99999, height: -5, behind: "transparent", name: "  " } as never);
    expect(o.width).toBe(0); // a bad size falls back to the display's own
    expect(o.height).toBe(0);
    expect(o.behind).toBe("black"); // a window can't be see-through
    expect(o.name).toBe("Output");
    const n = normalizeOutput({ id: "y", dest: "ndi", ndiName: "a\nb", width: 0, height: 0 } as never);
    expect([n.width, n.height, n.ndiName, n.behind]).toEqual([1920, 1080, "a b", "black"]);
  });

  it("keeps OMT outputs as network outputs", () => {
    const o = normalizeOutput({ id: "z", dest: "omt", name: " ", width: 0, height: 0, behind: "transparent" } as never);
    expect([o.dest, o.name, o.width, o.height, o.behind, o.ndiName]).toEqual(["omt", "OMT", 1920, 1080, "transparent", "Sanctuary Deck"]);
    expect(o.monitor).toBeUndefined();
    expect([isNetwork(o), networkLabel(o)]).toEqual([true, "OMT"]);
    expect([isNetwork(newOutput("ndi-lyrics", "n")), networkLabel(newOutput("ndi-lyrics", "n"))]).toEqual([true, "NDI"]);
    expect(isNetwork(newOutput("audience", "a"))).toBe(false);
    // An unknown transport is a display.
    expect(normalizeOutput({ id: "q", dest: "srt" } as never).dest).toBe("display");
  });

  it("sizes display outputs to the display unless set", () => {
    const o = newOutput("audience", "a");
    expect(outputSize(o, { width: 3840, height: 2160, scale: 2 })).toEqual({ w: 1920, h: 1080 });
    expect(outputSize({ ...o, width: 1280, height: 720 })).toEqual({ w: 1280, h: 720 });
  });

  it("knows when an output has to stream video", () => {
    const o = newOutput("ndi-program", "p");
    const f = { bg: { kind: "transparent" }, media: { kind: "video" }, blackout: false };
    expect(showsVideo(o, f)).toBe(true);
    expect(showsVideo({ ...o, layers: { ...o.layers, media: false } }, f)).toBe(false);
    expect(showsVideo(o, { ...f, blackout: true })).toBe(false);
  });

  it("keeps NDI names to one short line", () => {
    expect(ndiSourceName("")).toBe("Sanctuary Deck");
    expect(ndiSourceName("x".repeat(80))).toHaveLength(60);
  });

  it("normalizes placeholder screens, screen color, and display calibration", () => {
    const p = normalizeOutput({
      id: "ph1",
      dest: "display",
      placeholder: true,
      on: true,
      screenColorOn: true,
      screenColor: "#1A2B3C",
      brightness: 180,
      contrast: 40,
    });
    expect(p.placeholder).toBe(true);
    expect(p.on).toBe(false);
    expect([p.width, p.height]).toEqual([1920, 1080]);
    expect([p.screenColorOn, p.screenColor]).toEqual([true, "#1a2b3c"]);
    expect([p.brightness, p.contrast]).toEqual([150, 50]);
  });

  it("computes side-by-side monitor arrangement rectangles", () => {
    const rects = monitorArrangementRects([
      { index: 0, x: 0, y: 0, width: 1920, height: 1080, scale: 1 },
      { index: 1, x: 1920, y: 0, width: 1920, height: 1080, scale: 1 },
    ]);
    expect(rects).toHaveLength(2);
    expect(rects[0].left).toBeLessThan(rects[1].left);
    expect(rects[0].top).toBe(rects[1].top);
  });

  it("matches layer presets both ways", () => {
    const o = newOutput("audience", "a");
    for (const p of ["audience", "lyrics-only", "stream"]) {
      applyFeedPreset(o, p);
      expect(feedPresetOf(o)).toBe(p);
    }
    o.layers.media = true;
    expect(feedPresetOf(o)).toBe("custom");
  });
});

describe("video input layer", () => {
  it("draws inputs only with Video Input and pictures only with Media", () => {
    const L = normalizeOutput({ id: "a", layers: { media: true, input: false } as never }).layers;
    expect(drawsMedia(L, { kind: "video" })).toBe(true);
    expect(drawsMedia(L, { kind: "camera" })).toBe(false);
    expect(drawsMedia({ ...L, media: false, input: true }, { kind: "feed" })).toBe(true);
    expect(drawsMedia({ ...L, media: false, input: true }, { kind: "image" })).toBe(false);
  });
  it("keeps older settings' inputs with Media", () => {
    expect(normalizeOutput({ id: "a", layers: { media: false } as never }).layers.input).toBe(false);
    expect(normalizeOutput({ id: "b", layers: { media: true } as never }).layers.input).toBe(true);
  });

  it("keeps a network output's chosen frame rate, 29.97 by default", () => {
    const ndi = (fps?: string) => normalizeOutput({ id: "n", dest: "ndi", fps });
    expect(frameRateOf(ndi())).toMatchObject({ id: "29.97", n: 30000, d: 1001 });
    expect(ndi("25").fps).toBe("25");
    expect(frameRateOf(ndi("59.94"))).toMatchObject({ n: 60000, d: 1001 });
    expect(ndi("29.97").fps).toBeUndefined();
    expect(ndi("31").fps).toBeUndefined();
    expect(normalizeOutput({ id: "d", fps: "25" }).fps).toBeUndefined();
  });
});
