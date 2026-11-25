import Foundation
import Testing
@testable import StagecastCore

@Suite struct BibleTests {
    /// A minimal 66-book Bible: every book has 3 chapters of 20 verses. Indonesian names for two books.
    func fixtureJSON(abbr: String = "TB", name: String? = "Test Bible", books: Int = 66, breakVerse: Bool = false) -> Data {
        var list: [[String: Any]] = (0..<books).map { _ in
            ["chapters": (1...3).map { c in (1...20).map { v in "verse \(c):\(v)" } }]
        }
        list[0]["name"] = "Kejadian"
        if books > 42 { list[42]["name"] = "Yohanes" }
        if breakVerse { list[18]["chapters"] = [[42]] }
        var raw: [String: Any] = ["abbr": abbr, "books": list]
        if let name { raw["name"] = name }
        return try! JSONSerialization.data(withJSONObject: raw)
    }
    func message(_ data: Data) -> String? {
        do { _ = try Bible.validate(json: data); return nil } catch let e as BibleError { return e.message } catch { return "\(error)" }
    }
    func translated() throws -> Bible { try Bible.validate(json: fixtureJSON()) }

    @Test func acceptsACompleteBible() throws {
        #expect(try translated().abbr == "TB")
        #expect(try translated().books[0].name == "Kejadian")
        #expect(try translated().books[1].name == "Exodus")
    }
    @Test func rejectsAMissingBook() { #expect(message(fixtureJSON(books: 65))?.contains("66 books") == true) }
    @Test func rejectsABadAbbreviation() {
        #expect(message(fixtureJSON(abbr: "T B"))?.contains("abbr") == true)
        #expect(message(fixtureJSON(abbr: "../x"))?.contains("abbr") == true)
    }
    @Test func rejectsAVerseThatIsNotTextAndNamesTheBook() { #expect(message(fixtureJSON(breakVerse: true))?.contains("Book 19 (Psalms)") == true) }
    @Test func rejectsThingsThatAreNotBibles() {
        #expect(message(Data("null".utf8)) != nil)
        #expect(message(Data(#"{"abbr":"TB"}"#.utf8))?.contains("name") == true)
        #expect(message(Data("not json".utf8)) != nil)
    }

    @Test func resolvesTranslatedAndEnglishNames() throws {
        let b = try translated()
        let ref = try #require(parseRef(b, "Yoh 3:16"))
        #expect(ref.bookIndex == 42 && ref.chapter == 3 && ref.from == 16 && ref.to == 16)
        #expect(parseRef(b, "John 3:16")?.bookIndex == 42)
        let whole = try #require(parseRef(b, "Kejadian 2"))
        #expect(whole.bookIndex == 0 && whole.wholeChapter)
    }

    // The bundled KJV.
    @Test func bundledBibleHas66BooksAndJohn316() throws {
        let kjv = try Bible.bundled()
        #expect(kjv.books.count == 66 && kjv.abbr == "KJV" && kjv.books[18].name == "Psalms")
        let ref = try #require(parseRef(kjv, "John 3:16"))
        #expect(refVerses(ref).map(\.n) == [16])
        #expect(refVerses(ref)[0].text.hasPrefix("For God so loved the world"))
        #expect(refLabel(ref) == "John 3:16")
    }
    @Test func parsesReferenceSpellings() throws {
        let kjv = try Bible.bundled()
        let psalm = try #require(parseRef(kjv, "Ps 23"))
        #expect(psalm.bookIndex == 18 && psalm.wholeChapter && psalm.to == 6 && refLabel(psalm) == "Psalms 23")
        let cor = try #require(parseRef(kjv, "1 Cor 13:4-7"))
        #expect(cor.bookIndex == 45 && cor.from == 4 && cor.to == 7 && refLabel(cor) == "1 Corinthians 13:4-7")
        #expect(parseRef(kjv, "1cor13:4")?.bookIndex == 45)
        #expect(parseRef(kjv, "3 jn 1")?.bookIndex == 63)
    }
    @Test func rejectsNonReferencesAndClampsRanges() throws {
        let kjv = try Bible.bundled()
        #expect(parseRef(kjv, "John 99") == nil)
        #expect(parseRef(kjv, "John 3:99") == nil)
        #expect(parseRef(kjv, "hello") == nil)
        #expect(parseRef(kjv, "") == nil)
        #expect(parseRef(kjv, "John 3:30-99")?.to == 36)
        #expect(parseRef(kjv, "John 3:10-5") == nil)
    }
    @Test func searchFindsAllWordsAtWordStarts() throws {
        let kjv = try Bible.bundled()
        let hits = searchBible(kjv, "loved world")
        #expect(hits.contains { $0.ref == "John 3:16" })
        #expect(searchBible(kjv, "loved world", limit: 1).count == 1)
        #expect(searchBible(kjv, "a").isEmpty)
        #expect(searchBible(kjv, "love").allSatisfy { $0.text.lowercased().contains("love") })
        #expect(searchBible(kjv, "(love[").isEmpty)   // regex characters are plain text, never a crash
    }
    @Test func buildsScriptureSlides() throws {
        let kjv = try Bible.bundled()
        let ref = try #require(parseRef(kjv, "John 3:16-18"))
        let song = buildScriptureSong(kjv, ref, perSlide: 2)
        #expect(song.kind == "scripture" && song.title == "John 3:16-18" && song.author == "KJV")
        #expect(song.slides.map(\.label) == ["John 3:16-17", "John 3:18"])
        #expect(song.slides[0].footer == "John 3:16-17 KJV")
        #expect(song.slides[0].text.hasPrefix("16 For God so loved") && song.slides[0].text.contains("\n17 "))
        #expect(!song.slides[1].text.hasPrefix("18 "))
        #expect(song.bg == .color("#0b1d3a"))
    }
}
