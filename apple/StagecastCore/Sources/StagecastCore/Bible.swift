import Foundation

// Scripture lookup, a port of src/shared/bible.ts (the loading and importing that talk to Tauri stay
// in the apps; this file validates, parses references, searches and builds slides).

public struct BibleError: Error, Sendable, CustomStringConvertible {
    public let message: String
    public var description: String { message }
    init(_ message: String) { self.message = message }
}

public struct Book: Sendable, Equatable {
    public var name: String
    public var chapters: [[String]]
}

public struct Bible: Sendable, Equatable {
    public var name: String
    public var abbr: String
    public var books: [Book]
}

public struct Ref: Sendable, Equatable {
    public var bookIndex: Int
    public var book: Book
    public var chapter: Int   // 1-based
    public var from: Int      // 1-based verse
    public var to: Int
    public var wholeChapter: Bool
}

public struct SearchHit: Sendable, Equatable {
    public var ref: String
    public var text: String
}

/// Standard book order, each with accepted spellings (lowercase, no spaces or dots).
private let bookTable: [[String]] = [
    ["Genesis", "gen", "ge", "gn"], ["Exodus", "exo", "ex", "exod"], ["Leviticus", "lev", "le", "lv"],
    ["Numbers", "num", "nu", "nm", "numb"], ["Deuteronomy", "deut", "de", "dt"], ["Joshua", "josh", "jos", "jsh"],
    ["Judges", "judg", "jdg", "jg"], ["Ruth", "rut", "ru"], ["1 Samuel", "1sam", "1sa", "1sm", "isam"],
    ["2 Samuel", "2sam", "2sa", "2sm", "iisam"], ["1 Kings", "1ki", "1kgs", "1kin", "ikings"],
    ["2 Kings", "2ki", "2kgs", "2kin", "iikings"], ["1 Chronicles", "1chr", "1ch", "1chron"],
    ["2 Chronicles", "2chr", "2ch", "2chron"], ["Ezra", "ezr"], ["Nehemiah", "neh", "ne"], ["Esther", "est", "esth"],
    ["Job", "jb"], ["Psalms", "ps", "psa", "psalm", "pslm"], ["Proverbs", "pro", "prov", "prv", "pr"],
    ["Ecclesiastes", "ecc", "eccl", "eccles", "qoh"], ["Song of Solomon", "song", "sos", "ss", "songofsongs", "canticles"],
    ["Isaiah", "isa", "is"], ["Jeremiah", "jer", "je"], ["Lamentations", "lam", "la"], ["Ezekiel", "eze", "ezek", "ezk"],
    ["Daniel", "dan", "da", "dn"], ["Hosea", "hos", "ho"], ["Joel", "joe", "jl"], ["Amos", "amo", "am"],
    ["Obadiah", "oba", "obad", "ob"], ["Jonah", "jon", "jnh"], ["Micah", "mic", "mi"], ["Nahum", "nah", "na"],
    ["Habakkuk", "hab", "hb"], ["Zephaniah", "zep", "zeph", "zp"], ["Haggai", "hag", "hg"],
    ["Zechariah", "zec", "zech", "zc"], ["Malachi", "mal", "ml"], ["Matthew", "mat", "matt", "mt"],
    ["Mark", "mar", "mk", "mrk"], ["Luke", "luk", "lk"], ["John", "joh", "jhn", "jn"], ["Acts", "act", "ac"],
    ["Romans", "rom", "ro", "rm"], ["1 Corinthians", "1cor", "1co", "icor"], ["2 Corinthians", "2cor", "2co", "iicor"],
    ["Galatians", "gal", "ga"], ["Ephesians", "eph", "ep"], ["Philippians", "phil", "php", "pp"],
    ["Colossians", "col", "co"], ["1 Thessalonians", "1thess", "1th", "1thes"], ["2 Thessalonians", "2thess", "2th", "2thes"],
    ["1 Timothy", "1tim", "1ti", "1tm"], ["2 Timothy", "2tim", "2ti", "2tm"], ["Titus", "tit", "ti"],
    ["Philemon", "phm", "philem", "pm"], ["Hebrews", "heb", "he"], ["James", "jas", "jm"], ["1 Peter", "1pet", "1pe", "1pt"],
    ["2 Peter", "2pet", "2pe", "2pt"], ["1 John", "1joh", "1jhn", "1jn"], ["2 John", "2joh", "2jhn", "2jn"],
    ["3 John", "3joh", "3jhn", "3jn"], ["Jude", "jud", "jd"], ["Revelation", "rev", "re", "rv", "revelations"],
]

/// Lowercase letters and digits only.
private func norm(_ s: String) -> String {
    String(s.lowercased().unicodeScalars.filter { ("a"..."z").contains($0) || ("0"..."9").contains($0) }.map(Character.init))
}

/// The translation shipped with the app; others are imported by the user.
public let bundledBibleAbbr = "KJV"

private struct RawBook: Decodable { var name: String?; var chapters: [[String]] }
private struct RawBible: Decodable { var name: String; var abbr: String; var books: [RawBook] }

extension Bible {
    /// The bundled King James Version.
    public static func bundled() throws -> Bible {
        guard let url = Bundle.module.url(forResource: "kjv", withExtension: "json"), let data = try? Data(contentsOf: url) else {
            throw BibleError("Bible data not found")
        }
        return try validate(json: data, checkShape: false)
    }

    /// Checks a Bible file and explains the first problem in plain words.
    public static func validate(json data: Data) throws -> Bible { try validate(json: data, checkShape: true) }

    private static func validate(json data: Data, checkShape: Bool) throws -> Bible {
        if checkShape {
            guard let any = try? JSONSerialization.jsonObject(with: data) else { throw BibleError("This file isn't valid JSON.") }
            guard let r = any as? [String: Any] else { throw BibleError("This isn't a Bible file.") }
            guard let name = r["name"] as? String, !name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
                throw BibleError("The Bible file needs a \"name\", e.g. \"Terjemahan Baru\".")
            }
            _ = name
            guard let abbr = r["abbr"] as? String, abbr.range(of: "^[A-Za-z0-9]{1,12}$", options: .regularExpression) != nil else {
                throw BibleError("The Bible file needs an \"abbr\" of 1–12 letters or digits, e.g. \"TB\".")
            }
            _ = abbr
            let list = r["books"] as? [Any]
            guard let list, list.count == bookTable.count else {
                throw BibleError("The Bible file must have all \(bookTable.count) books in the standard order (Genesis to Revelation); this one has \(list?.count ?? 0).")
            }
            for (i, b) in list.enumerated() {
                let chapters = (b as? [String: Any])?["chapters"] as? [Any]
                let ok = chapters.map { !$0.isEmpty && $0.allSatisfy { ($0 as? [Any])?.allSatisfy { $0 is String } == true } } ?? false
                if !ok { throw BibleError("Book \(i + 1) (\(bookTable[i][0])) has no chapters, or a verse that isn't text.") }
            }
        }
        guard let raw = try? JSONDecoder().decode(RawBible.self, from: data) else { throw BibleError("This isn't a Bible file.") }
        return Bible(name: raw.name, abbr: raw.abbr, books: raw.books.enumerated().map { i, b in
            let own = b.name?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            return Book(name: own.isEmpty ? bookTable[i][0] : own, chapters: b.chapters)
        })
    }
}

private func resolveBook(_ bible: Bible, _ text: String) -> Int {
    let q = norm(text)
    if q.isEmpty { return -1 }
    // Exact name or alias first, then unambiguous prefix of a full name.
    if let exact = bookTable.firstIndex(where: { norm($0[0]) == q || $0.dropFirst().contains(q) }) { return exact }
    let prefix = bible.books.indices.filter { norm(bible.books[$0].name).hasPrefix(q) }
    if prefix.count == 1 { return prefix[0] }
    return prefix.count > 1 && q.count >= 3 ? prefix[0] : -1
}

private let refPattern = try! NSRegularExpression(
    pattern: #"^((?:[123]|i{1,3})?\s*[a-z][a-z.\s]*?)\s*(\d+)(?:\s*[:.]\s*(\d+)(?:\s*[-–—]\s*(\d+))?)?$"#, options: [.caseInsensitive])

/// Parses "John 3:16", "Ps 23", "1 Cor 13:4-7". Returns nil if it isn't a reference.
public func parseRef(_ bible: Bible, _ input: String) -> Ref? {
    let text = input.trimmingCharacters(in: .whitespacesAndNewlines)
    guard let m = refPattern.firstMatch(in: text, range: NSRange(text.startIndex..., in: text)) else { return nil }
    func group(_ i: Int) -> String? { Range(m.range(at: i), in: text).map { String(text[$0]) } }
    let bookIndex = resolveBook(bible, group(1) ?? "")
    if bookIndex < 0 { return nil }
    let book = bible.books[bookIndex]
    guard let chapter = group(2).flatMap({ Int($0) }), chapter >= 1, chapter <= book.chapters.count else { return nil }
    let count = book.chapters[chapter - 1].count
    guard let fromText = group(3), let fromRaw = Int(fromText) else {
        return Ref(bookIndex: bookIndex, book: book, chapter: chapter, from: 1, to: count, wholeChapter: true)
    }
    let from = max(1, fromRaw)
    let to = min(count, group(4).flatMap { Int($0) } ?? from)
    if from > count || to < from { return nil }
    return Ref(bookIndex: bookIndex, book: book, chapter: chapter, from: from, to: to, wholeChapter: false)
}

public func refLabel(_ r: Ref) -> String {
    if r.wholeChapter { return "\(r.book.name) \(r.chapter)" }
    return r.from == r.to ? "\(r.book.name) \(r.chapter):\(r.from)" : "\(r.book.name) \(r.chapter):\(r.from)-\(r.to)"
}

public func refVerses(_ r: Ref) -> [(n: Int, text: String)] {
    let verses = r.book.chapters[r.chapter - 1]
    return (r.from...max(r.from, r.to)).filter { $0 <= verses.count }.map { (n: $0, text: verses[$0 - 1]) }
}

/// All-words, case-insensitive search across the whole Bible. Each word must start a word in the verse
/// ("love" finds "loved", not "beloved").
public func searchBible(_ bible: Bible, _ query: String, limit: Int = 40) -> [SearchHit] {
    let words = query.lowercased().split(whereSeparator: \.isWhitespace).map(String.init).filter { $0.count > 1 }
    if words.isEmpty { return [] }
    let patterns = words.compactMap { try? NSRegularExpression(pattern: "\\b" + NSRegularExpression.escapedPattern(for: $0), options: [.caseInsensitive]) }
    var hits: [SearchHit] = []
    for book in bible.books {
        for (c, verses) in book.chapters.enumerated() {
            for (v, verse) in verses.enumerated() {
                let range = NSRange(verse.startIndex..., in: verse)
                if patterns.allSatisfy({ $0.firstMatch(in: verse, range: range) != nil }) {
                    hits.append(SearchHit(ref: "\(book.name) \(c + 1):\(v + 1)", text: verse))
                    if hits.count >= limit { return hits }
                }
            }
        }
    }
    return hits
}

/// Builds a playlist-ready presentation with `perSlide` verses on each slide.
public func buildScriptureSong(_ bible: Bible, _ ref: Ref, perSlide: Int, makeID: () -> String = { UUID().uuidString.lowercased() }) -> Song {
    let verses = refVerses(ref)
    let step = max(1, perSlide)
    var slides: [Slide] = []
    for start in stride(from: 0, to: verses.count, by: step) {
        let group = Array(verses[start..<min(start + step, verses.count)])
        let first = group[0].n, last = group[group.count - 1].n
        let label = first == last ? "\(ref.book.name) \(ref.chapter):\(first)" : "\(ref.book.name) \(ref.chapter):\(first)-\(last)"
        let text = group.map { group.count > 1 ? "\($0.n) \($0.text)" : $0.text }.joined(separator: "\n")
        slides.append(Slide(id: makeID(), label: label, text: text, footer: "\(label) \(bible.abbr)"))
    }
    return Song(id: makeID(), kind: "scripture", title: refLabel(ref), author: bible.abbr, slides: slides, bg: .color("#0b1d3a"))
}
