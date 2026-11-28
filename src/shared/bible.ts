import { invoke } from "@tauri-apps/api/core";
import { uid } from "./store";
import type { Slide, Song } from "./types";

/**
 * A Bible file: 66 books in the standard Protestant order. A book's `name` is optional; when
 * given (e.g. "Kejadian", "Yohanes") it is shown on slides and accepted in references.
 */
export interface RawBible {
  name: string;
  abbr: string;
  books: { name?: string; chapters: string[][] }[];
}

export interface Book {
  name: string;
  chapters: string[][];
}

export interface Bible {
  name: string;
  abbr: string;
  books: Book[];
}

export interface Ref {
  book: Book;
  bookIndex: number;
  chapter: number; // 1-based
  from: number; // 1-based verse
  to: number;
  wholeChapter: boolean;
}

/** Standard book order, each with accepted spellings (lowercase, no spaces or dots). */
const BOOKS: [string, ...string[]][] = [
  ["Genesis", "gen", "ge", "gn"],
  ["Exodus", "exo", "ex", "exod"],
  ["Leviticus", "lev", "le", "lv"],
  ["Numbers", "num", "nu", "nm", "numb"],
  ["Deuteronomy", "deut", "de", "dt"],
  ["Joshua", "josh", "jos", "jsh"],
  ["Judges", "judg", "jdg", "jg"],
  ["Ruth", "rut", "ru"],
  ["1 Samuel", "1sam", "1sa", "1sm", "isam"],
  ["2 Samuel", "2sam", "2sa", "2sm", "iisam"],
  ["1 Kings", "1ki", "1kgs", "1kin", "ikings"],
  ["2 Kings", "2ki", "2kgs", "2kin", "iikings"],
  ["1 Chronicles", "1chr", "1ch", "1chron"],
  ["2 Chronicles", "2chr", "2ch", "2chron"],
  ["Ezra", "ezr"],
  ["Nehemiah", "neh", "ne"],
  ["Esther", "est", "esth"],
  ["Job", "jb"],
  ["Psalms", "ps", "psa", "psalm", "pslm"],
  ["Proverbs", "pro", "prov", "prv", "pr"],
  ["Ecclesiastes", "ecc", "eccl", "eccles", "qoh"],
  ["Song of Solomon", "song", "sos", "ss", "songofsongs", "canticles"],
  ["Isaiah", "isa", "is"],
  ["Jeremiah", "jer", "je"],
  ["Lamentations", "lam", "la"],
  ["Ezekiel", "eze", "ezek", "ezk"],
  ["Daniel", "dan", "da", "dn"],
  ["Hosea", "hos", "ho"],
  ["Joel", "joe", "jl"],
  ["Amos", "amo", "am"],
  ["Obadiah", "oba", "obad", "ob"],
  ["Jonah", "jon", "jnh"],
  ["Micah", "mic", "mi"],
  ["Nahum", "nah", "na"],
  ["Habakkuk", "hab", "hb"],
  ["Zephaniah", "zep", "zeph", "zp"],
  ["Haggai", "hag", "hg"],
  ["Zechariah", "zec", "zech", "zc"],
  ["Malachi", "mal", "ml"],
  ["Matthew", "mat", "matt", "mt"],
  ["Mark", "mar", "mk", "mrk"],
  ["Luke", "luk", "lk"],
  ["John", "joh", "jhn", "jn"],
  ["Acts", "act", "ac"],
  ["Romans", "rom", "ro", "rm"],
  ["1 Corinthians", "1cor", "1co", "icor"],
  ["2 Corinthians", "2cor", "2co", "iicor"],
  ["Galatians", "gal", "ga"],
  ["Ephesians", "eph", "ep"],
  ["Philippians", "phil", "php", "pp"],
  ["Colossians", "col", "co"],
  ["1 Thessalonians", "1thess", "1th", "1thes"],
  ["2 Thessalonians", "2thess", "2th", "2thes"],
  ["1 Timothy", "1tim", "1ti", "1tm"],
  ["2 Timothy", "2tim", "2ti", "2tm"],
  ["Titus", "tit", "ti"],
  ["Philemon", "phm", "philem", "pm"],
  ["Hebrews", "heb", "he"],
  ["James", "jas", "jm"],
  ["1 Peter", "1pet", "1pe", "1pt"],
  ["2 Peter", "2pet", "2pe", "2pt"],
  ["1 John", "1joh", "1jhn", "1jn"],
  ["2 John", "2joh", "2jhn", "2jn"],
  ["3 John", "3joh", "3jhn", "3jn"],
  ["Jude", "jud", "jd"],
  ["Revelation", "rev", "re", "rv", "revelations"],
];

const norm = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]/g, "");

/** Indonesian (LAI) names and abbreviations, in the same order, so "Yoh 3:16" or "Mzm 23" work in any translation. */
const ID_ALIASES: string[] = [
  "kejadian kej", "keluaran kel", "imamat im", "bilangan bil", "ulangan ul", "yosua yos", "hakimhakim hakim hak", "rut",
  "1samuel 1sam", "2samuel 2sam", "1rajaraja 1raja 1raj", "2rajaraja 2raja 2raj", "1tawarikh 1taw", "2tawarikh 2taw",
  "ezra ezr", "nehemia neh", "ester est", "ayub ayb", "mazmur mzm", "amsal ams", "pengkhotbah pkh", "kidungagung kid",
  "yesaya yes", "yeremia yer", "ratapan rat", "yehezkiel yeh", "daniel dan", "hosea hos", "yoel yl", "amos am",
  "obaja ob", "yunus yun", "mikha mi", "nahum nah", "habakuk hab", "zefanya zef", "hagai hag", "zakharia za",
  "maleakhi mal", "matius mat", "markus mrk", "lukas luk", "yohanes yoh", "kisahpararasul kisahrasul kis", "roma rm",
  "1korintus 1kor", "2korintus 2kor", "galatia gal", "efesus ef", "filipi flp", "kolose kol", "1tesalonika 1tes",
  "2tesalonika 2tes", "1timotius 1tim", "2timotius 2tim", "titus tit", "filemon flm", "ibrani ibr", "yakobus yak",
  "1petrus 1ptr", "2petrus 2ptr", "1yohanes 1yoh", "2yohanes 2yoh", "3yohanes 3yoh", "yudas yud", "wahyu why",
];

/** Every accepted spelling of each book (normalised), English then Indonesian. */
const ALIASES: string[][] = BOOKS.map(([name, ...aliases], i) => [norm(name), ...aliases, ...ID_ALIASES[i].split(" ")]);

/** The default translation. */
export const BUNDLED = "KJV";
/** Translations shipped with the app, by abbreviation; others are imported by the user. */
const SHIPPED: Record<string, string> = { KJV: "/bibles/kjv.json", TB: "/bibles/tb.json" };
const isShipped = (abbr: string): boolean => Object.prototype.hasOwnProperty.call(SHIPPED, abbr);
const ABBR = /^[A-Za-z0-9]{1,12}$/;

/** Checks an imported Bible file and explains the first problem in plain words. */
export function validateBible(raw: unknown): RawBible {
  const r = raw as Partial<RawBible> | null;
  if (!r || typeof r !== "object") throw new Error("This isn't a Bible file.");
  if (typeof r.name !== "string" || !r.name.trim()) throw new Error("The Bible file needs a \"name\", e.g. \"Terjemahan Baru\".");
  if (typeof r.abbr !== "string" || !ABBR.test(r.abbr)) throw new Error("The Bible file needs an \"abbr\" of 1–12 letters or digits, e.g. \"TB\".");
  if (!Array.isArray(r.books) || r.books.length !== BOOKS.length) {
    throw new Error(`The Bible file must have all ${BOOKS.length} books in the standard order (Genesis to Revelation); this one has ${Array.isArray(r.books) ? r.books.length : 0}.`);
  }
  r.books.forEach((b, i) => {
    const ok =
      b &&
      Array.isArray(b.chapters) &&
      b.chapters.length > 0 &&
      b.chapters.every((c) => Array.isArray(c) && c.every((v) => typeof v === "string"));
    if (!ok) throw new Error(`Book ${i + 1} (${BOOKS[i][0]}) has no chapters, or a verse that isn't text.`);
  });
  return r as RawBible;
}

function toBible(raw: RawBible): Bible {
  return {
    name: raw.name,
    abbr: raw.abbr,
    books: raw.books.map((b, i) => ({ name: b.name?.trim() || BOOKS[i][0], chapters: b.chapters })),
  };
}

const cache = new Map<string, Promise<Bible>>();

/** Loads a translation once; later calls reuse the same promise. */
export function loadBible(abbr = BUNDLED): Promise<Bible> {
  let p = cache.get(abbr);
  if (!p) {
    const json: Promise<unknown> =
      isShipped(abbr)
        ? fetch(SHIPPED[abbr]).then((r) => {
            if (!r.ok) throw new Error(`Bible data not found (HTTP ${r.status})`);
            return r.json();
          })
        : invoke<string>("read_bible", { abbr }).then((text) => JSON.parse(text) as unknown);
    p = json
      .then((raw) => toBible(isShipped(abbr) ? (raw as RawBible) : validateBible(raw)))
      .catch((err: unknown) => {
        cache.delete(abbr); // allow a retry
        throw err;
      });
    cache.set(abbr, p);
  }
  return p;
}

/** Abbreviations of every available translation, the shipped ones first. */
export async function listBibles(): Promise<string[]> {
  const imported = await invoke<string[]>("list_bibles");
  const shipped = Object.keys(SHIPPED);
  return [...shipped, ...imported.filter((a) => !shipped.includes(a))];
}

/** Validates and stores an imported translation. Returns its abbreviation. */
export async function importBible(json: string): Promise<string> {
  let raw: RawBible;
  try {
    raw = validateBible(JSON.parse(json) as unknown);
  } catch (err) {
    if (err instanceof SyntaxError) throw new Error("This file isn't valid JSON.");
    throw err;
  }
  const abbr = raw.abbr.toUpperCase();
  if (isShipped(abbr)) throw new Error(`"${abbr}" is built in; give the imported translation a different abbr.`);
  await invoke("save_bible", { abbr, json: JSON.stringify({ ...raw, abbr }) });
  cache.delete(abbr);
  return abbr;
}

function resolveBook(bible: Bible, text: string): number {
  const q = norm(text);
  if (!q) return -1;
  // Exact name or alias first, then unambiguous prefix of a full name.
  const exact = ALIASES.findIndex((aliases) => aliases.includes(q));
  if (exact >= 0) return exact;
  const prefix = bible.books.map((b, i) => (norm(b.name).startsWith(q) ? i : -1)).filter((i) => i >= 0);
  return prefix.length === 1 ? prefix[0] : prefix.length > 1 && q.length >= 3 ? prefix[0] : -1;
}

/** Parses "John 3:16", "Ps 23", "1 Cor 13:4-7". Returns null if it isn't a reference. */
export function parseRef(bible: Bible, input: string): Ref | null {
  const m = input.trim().match(/^((?:[123]|i{1,3})?\s*[a-z][a-z.\s]*?)\s*(\d+)(?:\s*[:.]\s*(\d+)(?:\s*[-–—]\s*(\d+))?)?$/i);
  if (!m) return null;
  const bookIndex = resolveBook(bible, m[1]);
  if (bookIndex < 0) return null;
  const book = bible.books[bookIndex];
  const chapter = Number(m[2]);
  const verses = book.chapters[chapter - 1];
  if (!verses) return null;
  if (m[3] === undefined) return { book, bookIndex, chapter, from: 1, to: verses.length, wholeChapter: true };
  const from = Math.max(1, Number(m[3]));
  const to = Math.min(verses.length, m[4] ? Number(m[4]) : from);
  if (from > verses.length || to < from) return null;
  return { book, bookIndex, chapter, from, to, wholeChapter: false };
}

export function refLabel(r: Ref): string {
  if (r.wholeChapter) return `${r.book.name} ${r.chapter}`;
  return r.from === r.to ? `${r.book.name} ${r.chapter}:${r.from}` : `${r.book.name} ${r.chapter}:${r.from}-${r.to}`;
}

export function refVerses(r: Ref): { n: number; text: string }[] {
  const verses = r.book.chapters[r.chapter - 1];
  const out: { n: number; text: string }[] = [];
  for (let n = r.from; n <= r.to; n++) out.push({ n, text: verses[n - 1] });
  return out;
}

export interface SearchHit {
  ref: string;
  text: string;
}

/** All-words, case-insensitive search across the whole Bible. */
export function searchBible(bible: Bible, query: string, limit = 40): SearchHit[] {
  const words = query.toLowerCase().split(/\s+/).filter((w) => w.length > 1);
  if (!words.length) return [];
  // Each word must start a word in the verse ("love" finds "loved", not "beloved").
  const patterns = words.map((w) => new RegExp(`\\b${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`, "i"));
  const hits: SearchHit[] = [];
  for (const book of bible.books) {
    for (let c = 0; c < book.chapters.length; c++) {
      const verses = book.chapters[c];
      for (let v = 0; v < verses.length; v++) {
        if (patterns.every((re) => re.test(verses[v]))) {
          hits.push({ ref: `${book.name} ${c + 1}:${v + 1}`, text: verses[v] });
          if (hits.length >= limit) return hits;
        }
      }
    }
  }
  return hits;
}

/** Builds a playlist-ready presentation with `perSlide` verses on each slide. */
export function buildScriptureSong(bible: Bible, ref: Ref, perSlide: number): Song {
  const verses = refVerses(ref);
  const slides: Slide[] = [];
  for (let i = 0; i < verses.length; i += perSlide) {
    const group = verses.slice(i, i + perSlide);
    const first = group[0].n;
    const last = group[group.length - 1].n;
    const label = first === last ? `${ref.book.name} ${ref.chapter}:${first}` : `${ref.book.name} ${ref.chapter}:${first}-${last}`;
    slides.push({
      id: uid(),
      label,
      text: group.map((v) => (group.length > 1 ? `${v.n} ${v.text}` : v.text)).join("\n"),
      footer: `${label} ${bible.abbr}`,
    });
  }
  return {
    id: uid(),
    kind: "scripture",
    title: refLabel(ref),
    author: bible.abbr,
    slides,
    bg: { kind: "color", value: "#0b1d3a" },
  };
}
