import { describe, expect, it } from "vitest";
import { parseRef, validateBible, type RawBible } from "./bible";

/** A minimal 66-book Bible: every book has 3 chapters of 20 verses. Indonesian names for two books. */
function fixture(): RawBible {
  const books = Array.from({ length: 66 }, () => ({
    chapters: Array.from({ length: 3 }, (_, c) => Array.from({ length: 20 }, (_, v) => `verse ${c + 1}:${v + 1}`)),
  })) as RawBible["books"];
  books[0].name = "Kejadian";
  books[42].name = "Yohanes";
  return { name: "Test Bible", abbr: "TB", books };
}

describe("validateBible", () => {
  it("accepts a complete Bible", () => {
    expect(validateBible(fixture()).abbr).toBe("TB");
  });

  it("rejects a missing book", () => {
    const b = fixture();
    b.books.pop();
    expect(() => validateBible(b)).toThrow(/66 books/);
  });

  it("rejects a bad abbreviation", () => {
    expect(() => validateBible({ ...fixture(), abbr: "T B" })).toThrow(/abbr/);
    expect(() => validateBible({ ...fixture(), abbr: "../x" })).toThrow(/abbr/);
  });

  it("rejects a verse that isn't text and names the book", () => {
    const b = fixture();
    (b.books[18].chapters[0] as unknown[])[0] = 42;
    expect(() => validateBible(b)).toThrow(/Book 19 \(Psalms\)/);
  });

  it("rejects things that aren't Bibles", () => {
    expect(() => validateBible(null)).toThrow();
    expect(() => validateBible({ abbr: "TB" })).toThrow(/name/);
  });
});

describe("parseRef with translated book names", () => {
  // Mirrors what loadBible builds: translated names where given, English otherwise.
  const raw = fixture();
  const bible = {
    name: raw.name,
    abbr: raw.abbr,
    books: raw.books.map((b, i) => ({ name: b.name ?? `Book${i}`, chapters: b.chapters })),
  };

  it("resolves an Indonesian abbreviation", () => {
    const ref = parseRef(bible, "Yoh 3:16");
    expect(ref?.bookIndex).toBe(42);
    expect([ref?.chapter, ref?.from, ref?.to]).toEqual([3, 16, 16]);
  });

  it("still resolves the English name", () => {
    expect(parseRef(bible, "John 3:16")?.bookIndex).toBe(42);
  });

  it("resolves a whole chapter", () => {
    const ref = parseRef(bible, "Kejadian 2");
    expect(ref?.bookIndex).toBe(0);
    expect(ref?.wholeChapter).toBe(true);
  });
});

describe("Indonesian book names", () => {
  // KJV-style fixture: English names only, so these resolve through the aliases alone.
  const english = (): RawBible => {
    const b = fixture();
    b.books.forEach((x) => delete x.name);
    return b;
  };
  const bible = () => {
    const raw = english();
    return { name: raw.name, abbr: raw.abbr, books: raw.books.map((x, i) => ({ name: String(i), chapters: x.chapters })) };
  };

  it.each([
    ["Kej 1:1", 0],
    ["Mzm 2", 18],
    ["Mazmur 2:1", 18],
    ["Yoh 3:16", 42],
    ["Yohanes 3:16", 42],
    ["1Yoh 1:9", 61],
    ["1 Korintus 3:4-7", 45],
    ["Kis 2:1", 43],
    ["Kisah Para Rasul 2:1", 43],
    ["Flp 3:13", 49],
    ["Why 2:1", 65],
    ["Im 1:1", 2],
  ])("%s → book %i", (input, book) => {
    expect(parseRef(bible(), input)?.bookIndex).toBe(book);
  });

  it("English abbreviations still work", () => {
    expect(parseRef(bible(), "Jn 3:16")?.bookIndex).toBe(42);
    expect(parseRef(bible(), "Ps 2")?.bookIndex).toBe(18);
  });
});
