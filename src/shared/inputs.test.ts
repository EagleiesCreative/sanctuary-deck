import { describe, expect, it } from "vitest";
import { colorCss, feedFor, kindOf, mergeInputs, videoEmbed, webUrl, type VideoInput } from "./inputs";

const cam = (id: string, name = id): VideoInput => ({ id, name, deviceId: `dev-${id}`, deviceLabel: name });
const scr = (id: string): VideoInput => ({ id, name: id, kind: "screen", deviceId: "screen:1", deviceLabel: "Built-in" });

describe("kindOf", () => {
  it("treats inputs saved before kinds existed as cameras", () => expect(kindOf(cam("a"))).toBe("camera"));
  it("keeps other kinds", () => expect(kindOf(scr("s"))).toBe("screen"));
});

describe("mergeInputs", () => {
  const isCam = (i: VideoInput) => kindOf(i) === "camera";
  const all = [cam("a"), scr("s"), cam("b")];
  it("keeps entries outside the edited part, in place", () => {
    const out = mergeInputs(all, [cam("a", "Pastor"), cam("b")], isCam);
    expect(out.map((i) => i.id)).toEqual(["a", "s", "b"]);
    expect(out[0].name).toBe("Pastor");
  });
  it("drops removed and appends new ones", () => {
    const out = mergeInputs(all, [cam("b"), cam("c")], isCam);
    expect(out.map((i) => i.id)).toEqual(["s", "b", "c"]);
  });
});

describe("feedFor", () => {
  const sources = [
    { id: "window:7", label: "Keynote — Sermon.key" },
    { id: "ndi:STUDIO (vMix)", label: "STUDIO (vMix)" },
  ];
  it("finds by id", () => expect(feedFor({ id: "x", name: "x", kind: "ndi", deviceId: "ndi:STUDIO (vMix)", deviceLabel: "" }, sources)?.id).toBe("ndi:STUDIO (vMix)"));
  it("finds a window again by its name when its id changed", () =>
    expect(feedFor({ id: "x", name: "x", kind: "window", deviceId: "window:3", deviceLabel: "Keynote — Sermon.key" }, sources)?.id).toBe("window:7"));
  it("is undefined when it's gone", () => expect(feedFor({ id: "x", name: "x", kind: "window", deviceId: "window:3", deviceLabel: "Zoom" }, sources)).toBeUndefined());
});

describe("colorCss", () => {
  it("passes colours through", () => expect(colorCss("#1e3a8a")).toBe("#1e3a8a"));
  it("draws patterns", () => expect(colorCss("pattern:bars")).toContain("linear-gradient"));
  it("refuses anything else", () => expect(colorCss("red;background:url(x)")).toBe("#000"));
});

describe("webUrl", () => {
  it("adds https to a bare address", () => expect(webUrl("example.com/live")).toBe("https://example.com/live"));
  it("keeps http(s)", () => expect(webUrl("http://10.0.0.5:8080/")).toBe("http://10.0.0.5:8080/"));
  it("refuses other schemes", () => {
    expect(webUrl("javascript:alert(1)")).toBeNull();
    expect(webUrl("file:///etc/passwd")).toBeNull();
  });
  it("is null when empty", () => expect(webUrl("  ")).toBeNull());
});

describe("videoEmbed", () => {
  it("turns YouTube links into its player", () => {
    expect(videoEmbed("https://www.youtube.com/watch?v=dQw4w9WgXcQ")).toMatch(/^https:\/\/www\.youtube\.com\/embed\/dQw4w9WgXcQ\?.*autoplay=1.*loop=1.*playlist=dQw4w9WgXcQ/);
    expect(videoEmbed("https://youtu.be/dQw4w9WgXcQ?t=1m30s")).toContain("start=90");
    expect(videoEmbed("https://youtube.com/shorts/abc_DEF-123")).toContain("/embed/abc_DEF-123?");
    expect(videoEmbed("https://www.youtube.com/live/xyz123")).toContain("/embed/xyz123?");
    expect(videoEmbed("https://m.youtube.com/watch?v=abc&list=PL1")).toContain("list=PL1");
    expect(videoEmbed("https://www.youtube.com/playlist?list=PL1")).toContain("/embed/videoseries?");
  });
  it("turns Vimeo links into its player", () => expect(videoEmbed("https://vimeo.com/76979871")).toContain("player.vimeo.com/video/76979871"));
  it("leaves other pages alone", () => {
    expect(videoEmbed("https://example.com/watch?v=1")).toBeNull();
    expect(videoEmbed("https://www.youtube.com/")).toBeNull();
  });
});
