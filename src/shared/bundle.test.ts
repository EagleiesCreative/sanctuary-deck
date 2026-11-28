import { describe, expect, it } from "vitest";
import { packBundle, parseManifest, unpackBundle } from "./bundle";
import { normalizeLibrary, type Library } from "./store";
import type { Song } from "./types";

const song = (id: string, title: string, extra: Partial<Song> = {}): Song => ({
  id,
  title,
  author: "Trad.",
  slides: [{ id: `${id}-1`, label: "Verse 1", text: `${title} words` }],
  ...extra,
});

function library(): Library {
  const lib = normalizeLibrary({
    songs: [
      song("a", "Amazing Grace", {
        folder: "Hymns",
        bg: { kind: "image", path: "/Users/me/Pictures/sky.jpg" },
        presetId: "p-custom",
      }),
      song("b", "Silent Night", {
        folder: "Hymns/Christmas",
        slides: [
          {
            id: "b-1",
            label: "Verse 1",
            text: "Silent night",
            media: { kind: "video", path: "C:\\Media\\snow.mp4", name: "snow" },
            audio: { path: "/Users/me/Music/bells.mp3", name: "bells" },
            boxes: [{ kind: "image", text: "", path: "/Users/me/Pictures/sky.jpg", frame: { x: 0, y: 0, w: 10, h: 10 } } as never],
          },
        ],
      }),
      song("c", "Other", { folder: "Choruses" }),
      song("v", "snow", { kind: "media", mediaId: "m1", slides: [{ id: "v-1", label: "", text: "" }] }),
    ],
    services: [
      {
        id: "s1",
        name: "Sunday",
        date: "2026-12-06",
        updatedAt: 0,
        items: [
          { id: "i1", header: { title: "Worship", color: "#2b5ea8" } },
          { id: "i2", songId: "a", macroId: "mac" },
          { id: "i3", songId: "v" },
        ],
      },
    ],
    media: [{ id: "m1", kind: "video", path: "C:\\Media\\snow.mp4", name: "snow" }],
    presets: [{ id: "p-custom", name: "Big", style: { size: 9 } as never }],
    songFolders: ["Hymns", "Hymns/Christmas", "Hymns/Christmas/Empty", "Choruses"],
  })!;
  return lib;
}

describe("Sanctuary bundles", () => {
  it("packs a folder with its subfolders, presets and every file once", () => {
    const { manifest, files } = packBundle(library(), { kind: "folder", folder: "Hymns" });
    expect(manifest.songs.map((s) => [s.title, s.folder])).toEqual([
      ["Amazing Grace", "Hymns"],
      ["Silent Night", "Hymns/Christmas"],
    ]);
    expect(manifest.folders).toEqual(["Hymns", "Hymns/Christmas", "Hymns/Christmas/Empty"]);
    expect(manifest.presets.map((p) => p.id)).toEqual(["p-custom"]);
    expect(files).toEqual([
      ["/Users/me/Pictures/sky.jpg", "media/0001-sky.jpg"],
      ["C:\\Media\\snow.mp4", "media/0002-snow.mp4"],
      ["/Users/me/Music/bells.mp3", "media/0003-bells.mp3"],
    ]);
    expect(manifest.songs[1].slides[0].boxes?.[0].path).toBe("media/0001-sky.jpg");
  });

  it("packs a subfolder under its own name and leaves the library untouched", () => {
    const lib = library();
    const { manifest } = packBundle(lib, { kind: "folder", folder: "Hymns/Christmas" });
    expect(manifest.folders).toEqual(["Christmas", "Christmas/Empty"]);
    expect(manifest.songs[0].folder).toBe("Christmas");
    expect(lib.songs[1].slides[0].media?.path).toBe("C:\\Media\\snow.mp4");
  });

  it("packs a playlist with its media items, without macros", () => {
    const { manifest } = packBundle(library(), { kind: "playlist", serviceId: "s1" });
    expect(manifest.playlist?.items.map((p) => p.macroId)).toEqual([undefined, undefined, undefined]);
    expect(manifest.songs.map((s) => s.id)).toEqual(["a", "v"]);
    expect(manifest.media[0].path).toBe("media/0002-snow.mp4");
    expect(manifest.songs[0].folder).toBeUndefined();
  });

  it("unpacks into another library: new ids, local files, folders and a playlist", () => {
    const { manifest } = packBundle(library(), { kind: "playlist", serviceId: "s1" });
    const other = normalizeLibrary({ songs: [], playlist: [] })!;
    const files = new Map([["media/0001-sky.jpg", "/imported/0001-sky.jpg"]]);
    const res = unpackBundle(other, parseManifest(JSON.stringify(manifest)), files);
    expect(res.added).toBe(1);
    const grace = other.songs.find((s) => s.title === "Amazing Grace")!;
    expect(grace.id).not.toBe("a");
    expect(grace.bg).toEqual({ kind: "image", path: "/imported/0001-sky.jpg" });
    // A file the bundle didn't carry keeps its own name, for the team media folder to find.
    expect(other.media[0].path).toBe("snow.mp4");
    const svc = other.services.find((s) => s.id === res.serviceId)!;
    expect(svc.name).toBe("Sunday");
    expect(svc.items.map((p) => (p.header ? "header" : other.songs.find((s) => s.id === p.songId)?.title))).toEqual(["header", "Amazing Grace", "snow"]);
    expect(other.presets.some((p) => p.id === "p-custom")).toBe(true);
  });

  it("reuses songs that are already there and renames a clashing playlist", () => {
    const lib = library();
    const { manifest } = packBundle(lib, { kind: "playlist", serviceId: "s1" });
    const before = lib.songs.length;
    const res = unpackBundle(lib, parseManifest(JSON.stringify(manifest)), new Map());
    expect(res).toMatchObject({ added: 0, existing: 1 });
    // The media item (a generated song) comes in again; real songs don't double.
    expect(lib.songs.filter((s) => s.title === "Amazing Grace")).toHaveLength(1);
    expect(lib.songs.length).toBe(before + 1);
    expect(lib.services[lib.services.length - 1].name).toBe("Sunday (imported)");
    expect(lib.services[lib.services.length - 1].items[1].songId).toBe("a");
  });

  it("unpacks a folder bundle into its folders", () => {
    const { manifest } = packBundle(library(), { kind: "folder", folder: "Hymns/Christmas" });
    const other = normalizeLibrary({ songs: [], playlist: [] })!;
    const res = unpackBundle(other, parseManifest(JSON.stringify(manifest)), new Map());
    expect(res.folder).toBe("Christmas");
    expect(other.songFolders).toEqual(["Christmas", "Christmas/Empty"]);
    expect(other.songs[0].folder).toBe("Christmas");
  });

  it("refuses files that aren't bundles or come from a newer version", () => {
    expect(() => parseManifest("nope")).toThrow(/damaged/);
    expect(() => parseManifest("{}")).toThrow(/not a Sanctuary Bundle/);
    expect(() => parseManifest(JSON.stringify({ format: "sanctuary-bundle", version: 99 }))).toThrow(/newer/);
  });
});
