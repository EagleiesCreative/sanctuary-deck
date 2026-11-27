import { describe, expect, it } from "vitest";
import { findSpokenRefs, indonesianName, spokenLabel, WHISPER_HINT, type VerseCounts } from "./spoken-ref";

// Real chapter counts for the books used here; 40 verses each is enough for range checks.
const CHAPTERS: Record<number, number> = { 0: 50, 18: 150, 19: 31, 26: 12, 42: 21, 44: 16, 45: 16, 48: 6, 64: 1, 61: 5, 39: 28 };
const counts: VerseCounts = (book) => (CHAPTERS[book] ? Array.from({ length: CHAPTERS[book] }, () => 40) : undefined);
const label = (text: string): string[] => findSpokenRefs(text, counts).map((r) => spokenLabel(r, indonesianName));

describe("spoken references in Bahasa Indonesia", () => {
  it("reads the full spoken form", () => expect(label("mari kita buka Yohanes pasal tiga ayat enam belas")).toEqual(["Yohanes 3:16"]));
  it("reads ranges", () => {
    expect(label("Roma delapan ayat dua puluh delapan sampai tiga puluh")).toEqual(["Roma 8:28-30"]);
    expect(label("Silakan buka Roma Pasal delapan ayat 28-30. Kita tahu sekarang.")).toEqual(["Roma 8:28-30"]);
    expect(label("baca Efesus dua ayat delapan dan sembilan")).toEqual(["Efesus 2:8-9"]);
    expect(label("Terakhir, baka Efesus 2 ayat 8 dan 9, sebab karena kasih karunia")).toEqual(["Efesus 2:8-9"]);
  });
  it("reads numbered books", () => {
    expect(label("satu Korintus tiga belas ayat empat")).toEqual(["1 Korintus 13:4"]);
    expect(label("Lalu di satu korintus Pasal 13 ayat 4, Kasih itu.")).toEqual(["1 Korintus 13:4"]);
    expect(label("Korintus yang kedua pasal lima ayat tujuh belas")).toEqual(["2 Korintus 5:17"]);
    expect(label("I Korintus 13:4")).toEqual(["1 Korintus 13:4"]);
  });
  it("reads ordinal verses (from the GKI Sutopo sermon)", () => {
    expect(label("Firman Tuhan mendasari tema kita, saya akan bacakan Mazmur 128 ayat yang kedua. Apabila kau memakan")).toEqual(["Mazmur 128:2"]);
    expect(label("ayat ke-3 dari Yohanes pasal 1")).toEqual(["Yohanes 1"]);
  });
  it("reads a whole chapter", () => {
    expect(label("Dan Daud menulis dalam Mazmur dua puluh tiga, Tuhan adalah gembalaku")).toEqual(["Mazmur 23"]);
    expect(label("saya akan baca kan Mazmur 128.")).toEqual(["Mazmur 128"]);
    expect(label("Mazmur seratus dua puluh delapan")).toEqual(["Mazmur 128"]);
  });
  it("reads \"titik dua\" and two numbers in a row", () => {
    expect(label("Yohanes tiga titik dua enam belas")).toEqual(["Yohanes 3:16"]);
    expect(label("Yohanes 3 16")).toEqual(["Yohanes 3:16"]);
  });
  it("forgives a misheard name", () => {
    expect(label("buka Yohanis pasal 3 ayat 16")).toEqual(["Yohanes 3:16"]);
    expect(label("saya akan bacakan masmur 128 ayat yang kedua")).toEqual(["Mazmur 128:2"]);
  });
  it("finds several in one stretch", () =>
    expect(label("buka Yohanes 3:16, lalu Roma 8:28 dan juga Mazmur 23")).toEqual(["Yohanes 3:16", "Roma 8:28", "Mazmur 23"]));
});

describe("spoken references in English", () => {
  it("reads chapter and verse words", () => expect(label("turn to John chapter three verse sixteen")).toEqual(["Yohanes 3:16"]));
  it("reads two numbers after the name", () => expect(label("John three sixteen says")).toEqual(["Yohanes 3:16"]));
  it("reads numbered books and ranges", () => expect(label("first Corinthians thirteen verses four to seven")).toEqual(["1 Korintus 13:4-7"]));
  it("reads hundreds", () => expect(label("Psalm one hundred twenty eight")).toEqual(["Mazmur 128"]));
});

describe("things that are not references", () => {
  it.each([
    ["Yohanes Pembaptis datang untuk mempersiapkan jalan"],
    ["Tiga orang murid mengikuti Dia"],
    ["ayat-ayat ini mengajar kita"],
    ["Kekuatan Daniel yang benar. Agar apa yang kami lakukan"],
    ["kejadian 3 tahun lalu membuat kami sedih"],
    ["asal 2 orang setuju"],
    ["Petrus berkata kepada mereka 3 kali"],
    ["[Music]"],
    ["Terima kasih."],
  ])("ignores %s", (text) => expect(label(text)).toEqual([]));

  it("drops chapters that don't exist", () => {
    expect(label("Yudas pasal lima")).toEqual([]);
    expect(label("Yohanes pasal 40")).toEqual([]);
  });

  it("still allows everyday-word books when said as a reference", () => {
    expect(label("buka Kejadian pasal satu ayat satu")).toEqual(["Kejadian 1:1"]);
    expect(label("Kejadian 1:1")).toEqual(["Kejadian 1:1"]);
  });
});

describe("names", () => {
  it("writes Indonesian names", () => {
    expect(indonesianName(6)).toBe("Hakim-hakim");
    expect(indonesianName(10)).toBe("1 Raja-raja");
    expect(indonesianName(43)).toBe("Kisah Para Rasul");
    expect(indonesianName(42)).toBe("Yohanes");
  });
  it("gives Whisper the book names", () => {
    expect(WHISPER_HINT).toContain("Yohanes");
    expect(WHISPER_HINT).toContain("Korintus");
    expect(WHISPER_HINT).toMatch(/Pasal, ayat\.$/);
  });
  it("keeps the words it was heard in", () =>
    expect(findSpokenRefs("mari kita buka Yohanes pasal tiga ayat enam belas ya", counts)[0].heard).toBe("Yohanes pasal tiga ayat enam belas"));
});
