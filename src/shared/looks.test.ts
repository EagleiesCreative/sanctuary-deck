import { describe, expect, it } from "vitest";
import { applyLook, captureLook, lookIsLive, parseLooks } from "./looks";
import { newOutput } from "./outputs";

const outs = () => [
  { ...newOutput("audience", "a"), on: true },
  { ...newOutput("ndi-lyrics", "b"), on: true },
  { ...newOutput("stage", "s"), on: true },
];

describe("looks", () => {
  it("captures only the audience screens", () => {
    const look = captureLook(outs(), "l1", "Default");
    expect(Object.keys(look.screens)).toEqual(["a", "b"]);
  });

  it("applies a look and then reads as live", () => {
    const look = captureLook(outs(), "l1", "Words only");
    look.screens.a = { ...look.screens.a, media: false, input: false };
    const before = outs();
    expect(lookIsLive(look, before)).toBe(false);
    const after = applyLook(look, before);
    expect(after[0].layers.media).toBe(false);
    expect(after[2]).toEqual(before[2]);
    expect(lookIsLive(look, after)).toBe(true);
  });

  it("drops malformed stored looks", () => {
    const looks = parseLooks([{ id: "x", name: " ", screens: { a: { media: true }, b: 3 } }, null, { name: "no id" }]);
    expect(looks).toHaveLength(1);
    expect(looks[0].name).toBe("Look");
    expect(looks[0].screens.a.media).toBe(true);
    expect(looks[0].screens.a.text).toBe(false);
    expect(looks[0].screens.b).toBeUndefined();
  });
});
