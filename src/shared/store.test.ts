import { describe, expect, it } from "vitest";
import { cleanFolderName, dropTitleLine, folderLeaf, folderParent, folderTitle, freeFolderName, inFolder, mediaCueAt, movedPath, normalizeLibrary, parseLyrics, reflowLyrics, sectionLabel, songFolderNames } from "./store";
import { DEFAULT_THEME, type Song } from "./types";

const song = (labels: string[]): Song => ({
  id: "s1",
  title: "T",
  author: "",
  slides: labels.map((label, i) => ({ id: `x${i}`, label, text: "line" })),
});

describe("normalizeLibrary", () => {
  it("rejects data that isn't a library", () => {
    expect(normalizeLibrary({})).toBeNull();
    expect(normalizeLibrary({ songs: [] })).toBeNull();
  });

  it("turns plain black backgrounds into transparent and leaves other colours alone", () => {
    const old = song(["Verse 1", "Verse 1"]);
    old.bg = { kind: "color", value: "#000000" };
    old.slides[1].bg = { kind: "color", value: "#000000" };
    const blue: Song = { ...song(["Verse"]), id: "s2", bg: { kind: "color", value: "#0b1d3a" } };
    const lib = normalizeLibrary({ songs: [old, blue], playlist: [] })!;
    expect(lib.songs[0].bg).toEqual({ kind: "transparent" });
    expect(lib.songs[0].slides[1].bg).toEqual({ kind: "transparent" });
    expect(lib.songs[1].bg).toEqual({ kind: "color", value: "#0b1d3a" });
  });

  it("turns an older single playlist into the first service, sharing the same array", () => {
    const items = [{ id: "p1", songId: "s1" }];
    const lib = normalizeLibrary({ songs: [song(["Verse"])], playlist: items })!;
    expect(lib.services).toHaveLength(1);
    expect(lib.services[0].name).toBe("Service");
    expect(lib.services[0].items).toEqual(items);
    expect(lib.playlist).toBe(lib.services[0].items);
  });

  it("keeps saved services and accepts a library without the old playlist field", () => {
    const services = [
      { id: "a", name: "1 Dec", date: "2026-12-01", items: [{ id: "p1", songId: "s1" }], updatedAt: 1 },
      { id: "b", name: "8 Dec", items: [], updatedAt: 2 },
    ];
    const lib = normalizeLibrary({ songs: [song(["Verse"])], services })!;
    expect(lib.services.map((s) => s.id)).toEqual(["a", "b"]);
    expect(lib.playlist).toBe(lib.services[0].items);
  });

  it("fills in missing media and presets", () => {
    const lib = normalizeLibrary({ songs: [], playlist: [] })!;
    expect(lib.media).toEqual([]);
    expect(lib.presets.length).toBeGreaterThan(0);
    expect(lib.theme).toEqual(DEFAULT_THEME);
  });

  it("gives old presets the newer theme fields", () => {
    const lib = normalizeLibrary({
      songs: [],
      playlist: [],
      presets: [{ id: "p", name: "Old", style: { font: "Arial" } as never }],
    })!;
    expect(lib.presets[0].style.font).toBe("Arial");
    expect(lib.presets[0].style.lineHeight).toBe(DEFAULT_THEME.lineHeight);
  });

  it("folds old 'Slide N' labels into the previous section", () => {
    const lib = normalizeLibrary({ songs: [song(["Verse 1", "Slide 2", "Chorus"])], playlist: [] })!;
    expect(lib.songs[0].slides.map((s) => s.label)).toEqual(["Verse 1", "Verse 1", "Chorus"]);
  });
});

describe("parseLyrics", () => {
  it("labels slides from [Section] lines and continues the section", () => {
    const slides = parseLyrics("[Verse 1]\nA\nB\n\nC\n\n[Chorus]\nD");
    expect(slides.map((s) => [s.label, s.text])).toEqual([
      ["Verse 1", "A\nB"],
      ["Verse 1", "C"],
      ["Chorus", "D"],
    ]);
  });

  it("handles Windows line endings and blank input", () => {
    expect(parseLyrics("A\r\n\r\nB")).toHaveLength(2);
    expect(parseLyrics("  \n\n ")).toEqual([]);
  });
});

describe("mediaCueAt", () => {
  const pic = { kind: "image" as const, path: "/m/a.png", name: "a" };
  const vid = { kind: "video" as const, path: "/m/b.mp4", name: "b" };
  const slides = [{ id: "0" }, { id: "1", media: pic }, { id: "2" }, { id: "3", media: vid }, { id: "4" }].map((s) => ({ label: "", text: "", ...s }));

  it("carries a slide's media to the following slides until one has its own", () => {
    expect(mediaCueAt({ slides }, 0)).toBeNull();
    expect(mediaCueAt({ slides }, 1)).toEqual({ cue: pic, from: 1 });
    expect(mediaCueAt({ slides }, 2)).toEqual({ cue: pic, from: 1 });
    expect(mediaCueAt({ slides }, 3)).toEqual({ cue: vid, from: 3 });
    expect(mediaCueAt({ slides }, 4)).toEqual({ cue: vid, from: 3 });
  });

  it("copes with a slide number past the end", () => {
    expect(mediaCueAt({ slides }, 99)).toEqual({ cue: vid, from: 3 });
    expect(mediaCueAt({ slides: [] }, 0)).toBeNull();
  });
});

describe("song folders", () => {
  const song = (folder?: string, kind?: Song["kind"]): Song => ({ id: "x", title: "t", author: "", slides: [], ...(folder ? { folder } : {}), ...(kind ? { kind } : {}) });
  it("lists kept and used folders once, A–Z", () =>
    expect(songFolderNames({ songFolders: ["Hymns", "Empty"], songs: [song("hymns 2"), song("Hymns"), song(), song("Media", "media")] })).toEqual([
      "Empty",
      "Hymns",
      "hymns 2",
    ]));
  it("finds a free name", () => {
    expect(freeFolderName("New Folder", [])).toBe("New Folder");
    expect(freeFolderName("New Folder", ["new folder", "New Folder 2"])).toBe("New Folder 3");
  });
  it("keeps folders through a save", () => {
    const lib = normalizeLibrary({ songs: [], playlist: [], songFolders: ["Hymns", "", 3 as unknown as string] });
    expect(lib?.songFolders).toEqual(["Hymns"]);
  });
});

describe("section headings without brackets", () => {
  it("reads the lyrics file from the screenshot", () => {
    const raw = "KJ 1 Haleluya, Pujilah\n\nchorus\nHaleluya! Pujilah Allah\nDalam Kristus kita kenal Allah\n\nverse 1\nLangit, buana semesta\nkarna berkatNya tak henti\n\nverse 2\nWahai dunia, soraklah!\nTabuhlah tifa dan gendang";
    const slides = parseLyrics(dropTitleLine(raw, "KJ 001 Haleluya, Pujilah"));
    expect(slides.map((s) => [s.label, s.text.split("\n")[0]])).toEqual([
      ["Chorus", "Haleluya! Pujilah Allah"],
      ["Verse 1", "Langit, buana semesta"],
      ["Verse 2", "Wahai dunia, soraklah!"],
    ]);
  });

  it("knows the usual spellings", () => {
    expect(sectionLabel("VERSE 2:")).toBe("Verse 2");
    expect(sectionLabel("(Bridge)")).toBe("Bridge");
    expect(sectionLabel("Pre-chorus")).toBe("Pre-Chorus");
    expect(sectionLabel("reff")).toBe("Reff");
    expect(sectionLabel("Bait 03")).toBe("Bait 3");
    expect(sectionLabel("verse ii")).toBe("Verse II");
    expect(sectionLabel("Chorus x2")).toBe("Chorus");
    expect(sectionLabel("[Anything Goes]")).toBe("Anything Goes");
  });

  it("leaves lyric lines alone", () => {
    expect(sectionLabel("Verse of my heart")).toBeNull();
    expect(sectionLabel("Haleluya! Pujilah")).toBeNull();
    expect(sectionLabel("Tag, you're it")).toBeNull();
  });

  it("lets a heading on its own label the next block", () => {
    expect(parseLyrics("Chorus\n\nA\nB\n\nC").map((s) => [s.label, s.text])).toEqual([
      ["Chorus", "A\nB"],
      ["Chorus", "C"],
    ]);
    expect(reflowLyrics("Verse 1\n\nA\nB\nC", 2)).toBe("[Verse 1]\nA\nB\n\nC");
  });

  it("reflows bare headings into labelled slides", () => {
    expect(parseLyrics(reflowLyrics("chorus\nA\nB\nC", 2)).map((s) => [s.label, s.text])).toEqual([
      ["Chorus", "A\nB"],
      ["Chorus", "C"],
    ]);
  });

  it("only drops a title line that matches the title", () => {
    expect(dropTitleLine("Amazing Grace\n\nA", "Amazing Grace")).toBe("A");
    expect(dropTitleLine("Amazing grace how sweet\n\nA", "Amazing Grace")).toBe("Amazing grace how sweet\n\nA");
    expect(dropTitleLine("Amazing Grace\nA", "Amazing Grace")).toBe("Amazing Grace\nA");
  });
});

describe("nested song folders", () => {
  const song = (folder?: string): Song => ({ id: "x", title: "t", author: "", slides: [], ...(folder ? { folder } : {}) });
  it("lists parents and keeps each folder above its subfolders", () =>
    expect(songFolderNames({ songFolders: ["Worship", "Hymns/Christmas"], songs: [song("Hymns/Easter/Good Friday"), song("Hymns")] })).toEqual([
      "Hymns",
      "Hymns/Christmas",
      "Hymns/Easter",
      "Hymns/Easter/Good Friday",
      "Worship",
    ]));
  it("works with paths", () => {
    expect(folderParent("Hymns/Christmas")).toBe("Hymns");
    expect(folderParent("Hymns")).toBe("");
    expect(folderLeaf("Hymns/Christmas")).toBe("Christmas");
    expect(inFolder("Hymns/Christmas", "Hymns")).toBe(true);
    expect(inFolder("Hymns 2", "Hymns")).toBe(false);
    expect(movedPath("Hymns/Christmas/Carols", "Hymns", "Old/Hymns")).toBe("Old/Hymns/Christmas/Carols");
    expect(movedPath("Worship", "Hymns", "Old/Hymns")).toBe("Worship");
    expect(cleanFolderName(" A/B ")).toBe("A-B");
    expect(folderTitle("Hymns/Christmas")).toBe("Hymns › Christmas");
  });
});
