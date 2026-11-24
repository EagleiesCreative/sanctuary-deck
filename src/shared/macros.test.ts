import { describe, expect, it } from "vitest";
import { cleanMacros, describeAction } from "./macros";
import { newCountdown } from "./countdown";
import type { MacroAction } from "./types";

const lib = {
  countdowns: [{ ...newCountdown("c1"), name: "Service start" }],
  overlays: [{ id: "o1", name: "Logo", path: "/l.png", position: "tr" as const, size: 12, opacity: 1 }],
  musicPlaylists: [{ id: "m1", name: "Walk-in", trackIds: [], shuffle: false, loop: true, fadeMs: 3000 }],
  playlist: [{ id: "p1", songId: "s1" }],
  songs: [{ id: "s1", title: "Announcements", author: "", slides: [] }],
};

describe("describeAction", () => {
  it("says what every kind of action does", () => {
    const all: MacroAction[] = [
      { do: "music", op: "play", playlistId: "m1" },
      { do: "music", op: "stop" },
      { do: "countdown", id: "c1", op: "start" },
      { do: "overlay", id: "o1", on: true },
      { do: "lowerThird", on: false },
      { do: "message", text: "Wrap up" },
      { do: "clear", what: "all" },
      { do: "blackout", on: true },
      { do: "goLive", itemId: "p1" },
      { do: "stopCue" },
    ];
    const lines = all.map((a) => describeAction(a, lib));
    expect(lines).toContain("Play music “Walk-in”");
    expect(lines).toContain("Start countdown “Service start”");
    expect(lines).toContain("Go live: “Announcements”");
    for (const l of lines) expect(l.length).toBeGreaterThan(5);
  });
});

describe("cleanMacros", () => {
  it("drops actions whose countdown, overlay or item was deleted", () => {
    const macros = [
      {
        id: "x",
        name: "Pre-service",
        color: "#2b5ea8",
        actions: [
          { do: "countdown", id: "gone", op: "start" },
          { do: "overlay", id: "o1", on: true },
          { do: "goLive", itemId: "gone" },
          { do: "blackout", on: false },
        ] as MacroAction[],
      },
    ];
    expect(cleanMacros(macros, lib)[0].actions.map((a) => a.do)).toEqual(["overlay", "blackout"]);
  });
});
