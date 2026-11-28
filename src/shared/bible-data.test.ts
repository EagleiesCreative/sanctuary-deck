import tbJson from "../../public/bibles/tb.json";
import { describe, expect, it } from "vitest";
import { parseRef, refVerses, validateBible, type Bible } from "./bible";

/** The translations shipped in public/bibles must be complete and readable. */
function shipped(json: unknown): Bible {
  const raw = validateBible(json);
  return { name: raw.name, abbr: raw.abbr, books: raw.books.map((b, i) => ({ name: b.name ?? String(i), chapters: b.chapters })) };
}

describe("shipped Terjemahan Baru", () => {
  const tb = shipped(tbJson);

  it("is TB with Indonesian book names", () => {
    expect(tb.abbr).toBe("TB");
    expect(tb.books[0].name).toBe("Kejadian");
    expect(tb.books[65].name).toBe("Wahyu");
  });

  it.each([
    ["Yoh 3:16", "Karena begitu besar kasih Allah"],
    ["Kej 1:1", "Pada mulanya Allah"],
    ["Flp 4:13", "Segala perkara dapat kutanggung"],
    ["Mzm 23:1", "Mazmur Daud. TUHAN adalah gembalaku"],
    ["Kej 2:4", "Demikianlah riwayat langit dan bumi"],
  ])("%s", (q, start) => {
    const r = parseRef(tb, q);
    expect(r).not.toBeNull();
    expect(refVerses(r!)[0].text.startsWith(start)).toBe(true);
  });

  it("keeps TUHAN (the divine name) apart from Tuhan", () => {
    const text = (q: string) => refVerses(parseRef(tb, q)!)[0].text;
    expect(text("Kel 3:15")).toContain("Israel: TUHAN, Allah nenek moyangmu");
    expect(text("Yes 61:1")).toContain("Roh Tuhan ALLAH ada padaku");
    expect(text("Mat 4:7")).toContain("mencobai Tuhan, Allahmu");
  });
});
