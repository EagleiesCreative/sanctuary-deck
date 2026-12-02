import { describe, expect, it } from "vitest";
import { applyIncoming, canonical, changedFiles, describeCopy, parseKey, sharedFiles } from "./sync-diff";
import { DEFAULT_THEME, type Service, type Song } from "./types";

const song = (id: string, title = "Song"): Song => ({ id, title, author: "", slides: [{ id: `${id}-1`, label: "Verse", text: "line" }] });
const service = (id: string, items: Service["items"] = []): Service => ({ id, name: "Sunday", items, updatedAt: 1 });
const library = () => ({ songs: [song("a"), song("b")], services: [service("s1", [{ id: "p1", songId: "a" }])], theme: { ...DEFAULT_THEME }, presets: [] });

describe("sharedFiles and changedFiles", () => {
  it("has a file per song and service plus the look", () => {
    expect([...sharedFiles(library()).keys()]).toEqual(["song:a", "song:b", "service:s1", "look"]);
  });

  it("writes nothing when nothing changed", () => {
    const lib = library();
    expect(changedFiles(sharedFiles(lib), sharedFiles(lib))).toEqual({ write: [], remove: [] });
  });

  it("writes only the edited song and removes a deleted service", () => {
    const lib = library();
    const before = sharedFiles(lib);
    lib.songs[0].title = "Edited";
    lib.services = [];
    const diff = changedFiles(sharedFiles(lib), before);
    expect(diff.write.map(([k]) => k)).toEqual(["song:a"]);
    expect(diff.remove).toEqual(["service:s1"]);
  });

  it("compares a pretty-printed file equal to what would be written", () => {
    const lib = library();
    const pretty = JSON.stringify(lib.songs[0], null, 2);
    expect(canonical(pretty)).toBe(sharedFiles(lib).get("song:a"));
  });
});

describe("applyIncoming", () => {
  it("replaces a song by id and adds an unknown one", () => {
    const lib = library();
    expect(applyIncoming(lib, "song", "a", JSON.stringify(song("a", "From Booth")))).toBe(true);
    expect(lib.songs[0].title).toBe("From Booth");
    applyIncoming(lib, "song", "c", JSON.stringify(song("c")));
    expect(lib.songs.map((s) => s.id)).toEqual(["a", "b", "c"]);
  });

  it("removes a song deleted elsewhere", () => {
    const lib = library();
    applyIncoming(lib, "song", "b", null);
    expect(lib.songs.map((s) => s.id)).toEqual(["a"]);
  });

  it("updates a service in place, keeping its items array", () => {
    const lib = library();
    const shown = lib.services[0].items;
    const changed = { ...service("s1", [{ id: "p2", songId: "b" }]), name: "Christmas" };
    applyIncoming(lib, "service", "s1", JSON.stringify(changed));
    expect(lib.services[0].items).toBe(shown);
    expect(shown).toEqual([{ id: "p2", songId: "b" }]);
    expect(lib.services[0].name).toBe("Christmas");
  });

  it("takes the look from another computer", () => {
    const lib = library();
    applyIncoming(lib, "look", "look", JSON.stringify({ theme: { color: "#ff0000" }, presets: [] }));
    expect(lib.theme.color).toBe("#ff0000");
    expect(lib.theme.font).toBe(DEFAULT_THEME.font);
  });

  it("ignores files that aren't usable", () => {
    const lib = library();
    expect(applyIncoming(lib, "song", "a", "{not json")).toBe(false);
    expect(applyIncoming(lib, "song", "a", JSON.stringify({ id: "other", title: "x", slides: [] }))).toBe(false);
    expect(applyIncoming(lib, "service", "s1", JSON.stringify({ id: "s1" }))).toBe(false);
    expect(lib.songs[0].title).toBe("Song");
  });
});

describe("keys and conflict copies", () => {
  it("parses keys", () => {
    expect(parseKey("song:3f-2a")).toEqual({ kind: "song", id: "3f-2a" });
    expect(parseKey("look")).toEqual({ kind: "look", id: "look" });
  });

  it("reads who made a conflict copy", () => {
    const c = describeCopy("a1.conflict-BOOTH-PC-1795500000.json", 0);
    expect(c.machine).toBe("BOOTH-PC");
    expect(c.at.getTime()).toBe(1795500000 * 1000);
    expect(describeCopy("a1 (1).json", 1795400000).machine).toBeNull();
  });
  it("brings a playlist's variable values in from another computer, and clears them", () => {
    const lib = library();
    const items = lib.services[0].items;
    expect(applyIncoming(lib, "service", "s1", JSON.stringify({ ...service("s1"), items: [], variables: { Leader: "Andi", bad: 2 } }))).toBe(true);
    expect(lib.services[0].variables).toEqual({ Leader: "Andi" });
    expect(lib.services[0].items).toBe(items);
    applyIncoming(lib, "service", "s1", JSON.stringify(service("s1")));
    expect(lib.services[0].variables).toBeUndefined();
  });
});
