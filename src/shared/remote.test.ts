import { describe, expect, it } from "vitest";
import { buildRemoteState, firstLine } from "./remote";
import type { Song } from "./types";

const grace: Song = {
  id: "g",
  title: "Amazing Grace",
  author: "",
  slides: [
    { id: "a", label: "Verse 1", text: "Amazing grace\nhow sweet" },
    { id: "b", label: "Verse 1", text: "I once was lost" },
  ],
};
const verse: Song = { id: "v", kind: "scripture", title: "John 3:16", author: "TB", slides: [{ id: "c", label: "John 3:16", text: "For God so loved" }] };
const lib = {
  songs: [grace, verse],
  playlist: [{ id: "h", header: { title: "Worship", color: "#000" } }, { id: "p1", songId: "g" }, { id: "p2", songId: "v" }],
};
const idle = { item: -1, slide: -1, blackout: false, clearText: false };

describe("buildRemoteState", () => {
  it("maps the playlist one-to-one, headers included", () => {
    const s = buildRemoteState(lib, idle, "");
    expect(s.playlist).toEqual([
      { header: "Worship" },
      { title: "Amazing Grace", slides: [{ label: "Verse 1", line: "Amazing grace" }, { label: "Verse 1", line: "I once was lost" }] },
      { title: "John 3:16", slides: [{ label: "John 3:16", line: "For God so loved" }] },
    ]);
  });

  it("is empty when nothing is live", () => {
    const s = buildRemoteState(lib, idle, "ignored");
    expect([s.title, s.now, s.next, s.live]).toEqual(["", "", "", { item: -1, slide: -1 }]);
  });

  it("shows the live slide and what comes next", () => {
    const s = buildRemoteState(lib, { item: 1, slide: 0, blackout: true, clearText: false }, "I once was lost");
    expect(s.title).toBe("Amazing Grace");
    expect(s.now).toBe("Amazing grace\nhow sweet");
    expect(s.next).toBe("I once was lost");
    expect(s.blackout).toBe(true);
    expect(s.live).toEqual({ item: 1, slide: 0 });
  });

  it("treats an out-of-range live position as nothing live", () => {
    expect(buildRemoteState(lib, { ...idle, item: 1, slide: 9 }, "x").live).toEqual({ item: -1, slide: -1 });
  });
});

describe("firstLine", () => {
  it("skips blank lines and shortens long ones", () => {
    expect(firstLine("\n  \nHello")).toBe("Hello");
    const long = firstLine("x".repeat(100));
    expect(long).toHaveLength(60);
    expect(long.endsWith("…")).toBe(true);
  });
});
