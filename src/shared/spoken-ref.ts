// Bible references in spoken words, as speech-to-text writes them while a pastor preaches:
// "buka Yohanes pasal tiga ayat enam belas", "Mazmur 128 ayat yang kedua", "satu Korintus 13 ayat 4",
// "Roma delapan ayat 28 sampai 30", "John chapter three verse sixteen". Bahasa Indonesia first,
// English too. A book name only counts with a chapter number after it, so "Yohanes Pembaptis" or a
// misheard "Daniel yang benar" never makes a suggestion.

/** One reference heard. `book` is 0–65 in the standard order (Genesis … Revelation). */
export interface SpokenRef {
  book: number;
  chapter: number;
  /** First and last verse; none = the whole chapter. */
  from?: number;
  to?: number;
  /** The words it was heard in. */
  heard: string;
}

/** Verses per chapter for a book (its length is the number of chapters), to drop references that don't exist. */
export type VerseCounts = (book: number) => number[] | undefined;

// Indonesian (LAI Terjemahan Baru) and English names, in the standard order. A leading digit is
// the book's number ("1 Korintus"); the matcher also accepts "satu"/"I"/"pertama" for it.
const NAMES: string[][] = [
  ["kejadian", "genesis"],
  ["keluaran", "exodus"],
  ["imamat", "leviticus"],
  ["bilangan", "numbers"],
  ["ulangan", "deuteronomy"],
  ["yosua", "joshua"],
  ["hakim hakim", "hakim", "judges"],
  ["rut", "ruth"],
  ["1 samuel"],
  ["2 samuel"],
  ["1 raja raja", "1 raja", "1 kings"],
  ["2 raja raja", "2 raja", "2 kings"],
  ["1 tawarikh", "1 chronicles"],
  ["2 tawarikh", "2 chronicles"],
  ["ezra"],
  ["nehemia", "nehemiah"],
  ["ester", "esther"],
  ["ayub", "job"],
  ["mazmur", "psalm", "psalms"],
  ["amsal", "proverbs"],
  ["pengkhotbah", "ecclesiastes"],
  ["kidung agung", "song of songs", "song of solomon"],
  ["yesaya", "isaiah"],
  ["yeremia", "jeremiah"],
  ["ratapan", "lamentations"],
  ["yehezkiel", "ezekiel"],
  ["daniel"],
  ["hosea"],
  ["yoel", "joel"],
  ["amos"],
  ["obaja", "obadiah"],
  ["yunus", "jonah"],
  ["mikha", "micah"],
  ["nahum"],
  ["habakuk", "habakkuk"],
  ["zefanya", "zephaniah"],
  ["hagai", "haggai"],
  ["zakharia", "zechariah"],
  ["maleakhi", "malachi"],
  ["matius", "matthew"],
  ["markus", "mark"],
  ["lukas", "luke"],
  ["yohanes", "john"],
  ["kisah para rasul", "kisah rasul", "acts"],
  ["roma", "romans"],
  ["1 korintus", "1 corinthians"],
  ["2 korintus", "2 corinthians"],
  ["galatia", "galatians"],
  ["efesus", "ephesians"],
  ["filipi", "philippians"],
  ["kolose", "colossians"],
  ["1 tesalonika", "1 thessalonians"],
  ["2 tesalonika", "2 thessalonians"],
  ["1 timotius", "1 timothy"],
  ["2 timotius", "2 timothy"],
  ["titus"],
  ["filemon", "philemon"],
  ["ibrani", "hebrews"],
  ["yakobus", "james"],
  ["1 petrus", "1 peter"],
  ["2 petrus", "2 peter"],
  ["1 yohanes", "1 john"],
  ["2 yohanes", "2 john"],
  ["3 yohanes", "3 john"],
  ["yudas", "jude"],
  ["wahyu", "revelation", "revelations"],
];

/** Books that come in numbered parts, by their name without the number ("korintus" → [45, 46]). */
const NUMBERED = new Map<string, number[]>();
/** Every name without a number → book. ("Yohanes" alone is the Gospel; "1 Yohanes" the letter.) */
const PLAIN = new Map<string, number>();
NAMES.forEach((names, book) => {
  for (const n of names) {
    const m = n.match(/^([123]) (.+)$/);
    if (m) {
      const list = NUMBERED.get(m[2]) ?? [];
      list[Number(m[1]) - 1] = book;
      NUMBERED.set(m[2], list);
    } else PLAIN.set(n, book);
  }
});
const ALL_NAMES = [...new Set([...PLAIN.keys(), ...NUMBERED.keys()])];

// ---------------------------------------------------------------- numbers in words

const ID_UNITS: Record<string, number> = { nol: 0, satu: 1, dua: 2, tiga: 3, empat: 4, lima: 5, enam: 6, tujuh: 7, delapan: 8, sembilan: 9 };
const EN_UNITS: Record<string, number> = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
  thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
};
const EN_TENS: Record<string, number> = { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };
const EN_ORD: Record<string, number> = { first: 1, second: 2, third: 3 };

/** An Indonesian ordinal word: "pertama" → 1, "kedua" → 2, "kesepuluh" → 10. */
function idOrdinal(w: string): number | null {
  if (w === "pertama" || w === "kesatu") return 1;
  if (w === "kesepuluh") return 10;
  if (w === "kesebelas") return 11;
  const m = w.match(/^ke(.+)$/);
  return m && m[1] in ID_UNITS ? ID_UNITS[m[1]] : null;
}

interface Tok {
  w: string;
  /** The number this word (or run of words) stands for. */
  n?: number;
  /** Said as an ordinal ("kedua", "first"). */
  ord?: boolean;
  /** Where it starts in the original text. */
  at: number;
}

/** Reads a run of number words starting at `i`: its value, how many words, and whether it's an ordinal. */
function readNumber(words: string[], i: number): { n: number; used: number; ord: boolean } | null {
  const w0 = words[i];
  if (/^\d+$/.test(w0)) return { n: Number(w0), used: 1, ord: false };
  const o = idOrdinal(w0);
  if (o !== null) {
    // "ketiga belas" → 13
    return words[i + 1] === "belas" ? { n: o + 10, used: 2, ord: true } : { n: o, used: 1, ord: true };
  }
  if (w0 in EN_ORD) return { n: EN_ORD[w0], used: 1, ord: true };
  let j = i;
  let total = 0;
  let cur = 0;
  let any = false;
  while (j < words.length) {
    const w = words[j];
    if (w === "sepuluh") cur += 10;
    else if (w === "sebelas") cur += 11;
    else if (w === "seratus") {
      total += 100;
    } else if (w === "belas" && any && cur < 10) cur += 10;
    else if (w === "puluh" && any && cur < 10) cur *= 10;
    else if (w === "ratus" && any && cur < 10) {
      total += cur * 100;
      cur = 0;
    } else if (w in ID_UNITS) {
      // A unit only follows a round number ("dua puluh delapan"); two bare units in a row stop.
      if (any && cur % 10 !== 0) break;
      if (any && cur === 0 && total === 0) break;
      cur += ID_UNITS[w];
    } else if (w in EN_TENS) {
      // "one hundred twenty": tens may follow hundreds, not other numbers.
      if (any && !(cur === 0 && total > 0)) break;
      cur += EN_TENS[w];
    } else if (w in EN_UNITS) {
      if (any && (cur % 10 !== 0 || cur === 0)) break;
      cur += EN_UNITS[w];
    } else if (w === "hundred" && any) {
      total += cur * 100;
      cur = 0;
    } else break;
    any = true;
    j++;
  }
  return any ? { n: total + cur, used: j - i, ord: false } : null;
}

/** The text's words, lowercased and without accents, with number words turned into numbers. */
function tokenize(text: string): Tok[] {
  const raw: { w: string; at: number }[] = [];
  const clean = text.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "");
  // "3:16" and "28-30" come apart into their parts, like spoken numbers.
  const re = /\d+|[a-z]+|[:\-–—]/g;
  for (let m = re.exec(clean); m; m = re.exec(clean)) raw.push({ w: m[0].replace(/[–—]/, "-"), at: m.index });
  const words = raw.map((r) => r.w);
  const out: Tok[] = [];
  for (let i = 0; i < raw.length; ) {
    // "ke-3" / "ke 3": an ordinal written with digits
    const k = raw[i].w === "ke" ? (raw[i + 1]?.w === "-" ? i + 2 : i + 1) : -1;
    if (k > 0 && /^\d+$/.test(raw[k]?.w ?? "")) {
      out.push({ w: raw[k].w, n: Number(raw[k].w), ord: true, at: raw[i].at });
      i = k + 1;
      continue;
    }
    const num = readNumber(words, i);
    if (num) {
      out.push({ w: words.slice(i, i + num.used).join(" "), n: num.n, ord: num.ord, at: raw[i].at });
      i += num.used;
      continue;
    }
    out.push({ w: raw[i].w, at: raw[i].at });
    i++;
  }
  return out;
}

// ---------------------------------------------------------------- book names

/** Edit distance, giving up once it's over `max`. */
function distance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      best = Math.min(best, cur[j]);
    }
    if (best > max) return max + 1;
    prev = cur;
  }
  return prev[b.length];
}

/** How far off a heard name may be: exact for short names (Roma, Rut, Amos), 1 letter from 5, 2 from 8. */
const slack = (name: string): number => (name.length >= 8 ? 2 : name.length >= 5 ? 1 : 0);

/** The book name starting at token `i`, and how many tokens it used. */
function bookAt(toks: Tok[], i: number): { name: string; used: number } | null {
  let best: { name: string; used: number; d: number } | null = null;
  for (let len = 1; len <= 3 && i + len <= toks.length; len++) {
    const parts = toks.slice(i, i + len);
    if (parts.some((t) => t.n !== undefined || !/^[a-z]+$/.test(t.w))) break;
    const spaced = parts.map((t) => t.w).join(" ");
    const joined = parts.map((t) => t.w).join("");
    for (const name of ALL_NAMES) {
      const flat = name.replace(/ /g, "");
      if (spaced === name || joined === flat) return { name, used: len };
      // Misheard: "Yohanis", "masmur", "mas muro" (one name heard as two words).
      const s = slack(flat);
      // Short heard words ("asal") are never stretched into a book ("Amsal").
      if (!s || joined.length < 5) continue;
      const d = distance(joined, flat, s);
      if (d <= s && (!best || d < best.d)) best = { name, used: len, d };
    }
  }
  return best ? { name: best.name, used: best.used } : null;
}

/**
 * Book names that are also everyday words ("kejadian" = event, "bilangan" = number, "ulangan" = test,
 * "hakim" = judge, "pengkhotbah" = preacher, "numbers", "acts", "job"…). These count only when
 * "pasal"/"chapter" or a verse number is said too, so "kejadian 3 tahun lalu" is no reference.
 */
const EVERYDAY = new Set([
  "kejadian", "keluaran", "bilangan", "ulangan", "hakim", "hakim hakim", "ratapan", "wahyu", "pengkhotbah", "amsal", "kisah rasul",
  "numbers", "acts", "judges", "job", "mark", "revelation", "lamentations", "james",
]);

const CHAPTER_WORDS = new Set(["pasal", "psl", "chapter", "bab"]);
const VERSE_WORDS = new Set(["ayat", "ay", "verse", "verses", "vs", "titik"]);
const TO_WORDS = new Set(["sampai", "hingga", "sampe", "to", "through", "thru", "until", "-", "sd"]);
const SKIP = new Set(["yang", "the", "kitab", "of"]);
/** A word after a name that makes it a person, not a book ("Yohanes Pembaptis", "Petrus berkata"). */
const PERSON_AFTER = new Set(["pembaptis", "baptist", "berkata", "said", "says", "menulis", "wrote"]);

/**
 * Every Bible reference in a stretch of heard text, in order. With `counts`, references to
 * chapters that don't exist are dropped, and verses are kept inside their chapter.
 */
export function findSpokenRefs(text: string, counts?: VerseCounts): SpokenRef[] {
  const toks = tokenize(text);
  const out: SpokenRef[] = [];
  const num = (k: number): number | undefined => toks[k]?.n;
  for (let i = 0; i < toks.length; i++) {
    // A book's number before its name: "1 Korintus", "satu Korintus", "I Korintus".
    let partNo: number | undefined;
    let start = i;
    const t = toks[i];
    // (Ordinals too: "first Corinthians", "pertama Korintus".)
    if (t.n !== undefined && t.n >= 1 && t.n <= 3) {
      partNo = t.n;
      start = i + 1;
    } else if (/^i{1,3}$/.test(t.w)) {
      partNo = t.w.length;
      start = i + 1;
    }
    let found = partNo !== undefined && start < toks.length ? bookAt(toks, start) : null;
    if (found && !NUMBERED.has(found.name)) found = null;
    if (!found) {
      partNo = undefined;
      start = i;
      found = bookAt(toks, i);
    }
    if (!found) continue;
    let j = start + found.used;
    let book: number | undefined;
    const parts = NUMBERED.get(found.name);
    if (parts) {
      // "Korintus pertama", "Korintus yang kedua": the book's number said after the name.
      let k = j;
      while (toks[k]?.w === "yang") k++;
      if (partNo === undefined && toks[k]?.ord && toks[k].n! <= parts.length && (CHAPTER_WORDS.has(toks[k + 1]?.w ?? "") || num(k + 1) !== undefined)) {
        partNo = toks[k].n;
        j = k + 1;
      }
      book = partNo !== undefined ? parts[partNo - 1] : PLAIN.get(found.name);
    } else book = PLAIN.get(found.name);
    if (book === undefined) continue;
    if (PERSON_AFTER.has(toks[j]?.w ?? "")) continue;

    // [pasal] N [: | ayat [yang]] M [sampai | - | dan] K
    const skipWords = (): void => {
      while (toks[j] && toks[j].n === undefined && SKIP.has(toks[j].w)) j++;
    };
    skipWords();
    const sawChapterWord = CHAPTER_WORDS.has(toks[j]?.w ?? "");
    if (sawChapterWord) {
      j++;
      skipWords();
    }
    const chapter = num(j);
    if (chapter === undefined) continue;
    j++;
    let from: number | undefined;
    let to: number | undefined;
    const afterChapter = j;
    skipWords();
    const w = toks[j]?.w ?? "";
    if (w === ":" || VERSE_WORDS.has(w)) {
      // "titik dua" is ":" said aloud.
      if (w === "titik") {
        if (num(j + 1) !== 2) {
          j = afterChapter;
        } else j += 2;
      } else j++;
      skipWords();
      if (num(j) !== undefined) {
        from = num(j);
        j++;
      }
    } else if (!sawChapterWord && num(afterChapter) !== undefined && !toks[afterChapter].ord) {
      // "John three sixteen", "Yohanes 3 16": two numbers in a row after the name.
      from = num(afterChapter);
      j = afterChapter + 1;
    } else j = afterChapter;
    if (from !== undefined) {
      const k = j;
      if (toks[k] && TO_WORDS.has(toks[k].w)) {
        let m = k + 1;
        while (toks[m] && toks[m].n === undefined && (SKIP.has(toks[m].w) || VERSE_WORDS.has(toks[m].w))) m++;
        if ((num(m) ?? 0) > from) {
          to = num(m);
          j = m + 1;
        }
      } else if ((toks[k]?.w === "dan" || toks[k]?.w === "and") && num(k + 1) === from + 1) {
        // "ayat 8 dan 9" → 8-9
        to = from + 1;
        j = k + 2;
      }
    }

    if (EVERYDAY.has(found.name) && !sawChapterWord && from === undefined) continue;

    // Check against the Bible: the chapter must exist; verses stay inside it.
    const chapters = counts?.(book);
    if (chapters) {
      if (chapter < 1 || chapter > chapters.length) continue;
      const max = chapters[chapter - 1];
      if (from !== undefined && (from < 1 || from > max)) from = to = undefined;
      if (to !== undefined) to = Math.min(to, max);
    } else if (chapter < 1 || chapter > 150) continue;

    const from0 = toks[i].at;
    const last = toks[Math.max(i, j - 1)];
    const end = last.at + last.w.length;
    out.push({
      book,
      chapter,
      ...(from !== undefined ? { from, to: to ?? from } : {}),
      heard: text.slice(from0, Math.max(end, from0)).trim(),
    });
    i = Math.max(i, j - 1);
  }
  return out;
}

/** "Yohanes 3:16", "Roma 8:28-30", "Mazmur 23", with the given book names (e.g. the Bible's own). */
export function spokenLabel(r: SpokenRef, bookName: (book: number) => string): string {
  const name = bookName(r.book);
  if (r.from === undefined) return `${name} ${r.chapter}`;
  return r.to !== undefined && r.to !== r.from ? `${name} ${r.chapter}:${r.from}-${r.to}` : `${name} ${r.chapter}:${r.from}`;
}

/** A book's Indonesian name: "Yohanes", "1 Korintus", "Hakim-hakim", "Kisah Para Rasul". */
export function indonesianName(book: number): string {
  const n = NAMES[book]?.[0] ?? "";
  return n
    .replace(/(hakim|raja) \1/, "$1-$1")
    .split(" ")
    .map((p) => p.charAt(0).toUpperCase() + p.slice(1))
    .join(" ")
    .replace(/-(\w)/, (_, c: string) => `-${c.toLowerCase()}`);
}

/** Words Whisper is given beforehand so it spells the books and "pasal"/"ayat" correctly. */
export const WHISPER_HINT =
  NAMES.filter((n) => !/^[23] /.test(n[0]))
    .map((n) => indonesianName(NAMES.indexOf(n)).replace(/^1 /, ""))
    .join(", ") + ". Pasal, ayat.";
