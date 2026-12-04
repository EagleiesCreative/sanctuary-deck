import Foundation
import StagecastCore
import Testing
@testable import StagecastMac

@MainActor @Suite struct MainViewTests {
    func song(_ id: String, _ title: String, author: String = "", kind: String? = nil, texts: [String] = ["x"]) -> Song {
        var s = try! JSONDecoder().decode(Song.self, from: Data(TestLibrary.song(id, title, texts).utf8))
        s.author = author; s.kind = kind
        return s
    }
    func model() -> AppModel { AppModel(defaults: UserDefaults(suiteName: "test-\(UUID().uuidString)")!, machine: "test") }

    @Test func songListFiltersByTitleAuthorAndLyricsAndSortsByTitle() {
        let songs = [song("1", "Zion", author: "Smith"), song("2", "Amazing Grace", author: "Newton", texts: ["how sweet the sound"]), song("3", "Media", kind: "media"), song("4", "Beta", texts: ["wretch like me"])]
        #expect(SongFilter.filter(songs, query: "").map(\.title) == ["Amazing Grace", "Beta", "Zion"])      // media items are hidden, sorted by title
        #expect(SongFilter.filter(songs, query: "  NEWTON ").map(\.title) == ["Amazing Grace"])
        #expect(SongFilter.filter(songs, query: "zio").map(\.title) == ["Zion"])
        #expect(SongFilter.filter(songs, query: "wretch").map(\.title) == ["Beta"])
        #expect(SongFilter.filter(songs, query: "nothing like this").isEmpty)
    }

    @Test func addingASongAppendsToThePlaylistAndSelectsIt() async throws {
        let m = model()
        await m.openLibrary(try TestLibrary.make())
        m.addToPlaylist(songID: "a")
        #expect(m.shownItems.count == 3 && m.show.selected == 2 && m.shownItems[2].songId == "a")
    }

    @Test func liveCardIsTheOneAtShowItemAndSlide() async throws {
        let m = model()
        await m.openLibrary(try TestLibrary.make())
        m.goLive(item: 0, slide: 1)
        let cards = ShowCards.cards(for: m.library.songs.first { $0.id == "a" }, item: 0, show: m.show, liveHere: true)
        #expect(cards.map(\.isLive) == [false, true] && cards.map(\.text) == ["a text 0", "a text 1"] && cards.map(\.number) == [1, 2])
        let other = ShowCards.cards(for: m.library.songs.first { $0.id == "b" }, item: 1, show: m.show, liveHere: true)
        #expect(other.allSatisfy { !$0.isLive })
        #expect(ShowCards.cards(for: nil, item: 0, show: m.show, liveHere: true).isEmpty)
    }

    @Test func selectingAnItemShowsItsSlidesWithoutGoingLive() async throws {
        let m = model()
        await m.openLibrary(try TestLibrary.make())
        m.select(item: 1)
        #expect(m.show.selected == 1 && m.show.item == -1 && m.selectedSong?.id == "b")
        m.select(item: 99)
        #expect(m.show.selected == 1)
    }

    @Test func draggingAnItemMovesItAndKeepsTheLiveSlide() async throws {
        let m = model()
        await m.openLibrary(try TestLibrary.make())
        m.addToPlaylist(songID: "a")          // [ia, ib, new-a]
        m.goLive(item: 0, slide: 1)           // live: first entry
        m.moveItem(from: 0, insertingAt: 3)   // drag the first entry to the end
        #expect(m.shownItems.map(\.id).first == "ib" && m.shownItems.last?.id == "ia" && m.show.item == 2 && m.frame.text == "a text 1")
        m.moveItem(from: 2, insertingAt: 0)   // and back to the top
        #expect(m.shownItems.first?.id == "ia" && m.show.item == 0)
    }

    @Test func conflictRowsNameTheItemAndWhoSavedIt() {
        let songs = [song("a", "Alpha")]
        let service = Service(id: "sv", name: "Sunday", date: nil, items: [], updatedAt: 0)
        let files = [
            ConflictFile(kind: .song, id: "a", file: "a.conflict-Studio-1764000000.json", json: "{}", modifiedSecs: 1),
            ConflictFile(kind: .service, id: "sv", file: "sv.conflict-pc-1764000100.json", json: "{}", modifiedSecs: 1),
            ConflictFile(kind: .song, id: "gone", file: "gone.json", json: "{}", modifiedSecs: 99),
            ConflictFile(kind: .look, id: "look", file: "look.conflict-x-1764000200.json", json: "{}", modifiedSecs: 1),
        ]
        let rows = ConflictRows.rows(files, songs: songs, services: [service])
        #expect(rows.map(\.title) == ["Alpha", "Sunday", "(deleted song)", "Look and presets"])
        #expect(rows[0].detail.contains("Studio") && rows[2].detail.contains("another computer") == false)
        #expect(rows.map(\.id).count == 4 && Set(rows.map(\.id)).count == 4)
    }

    @Test func statusTextDescribesTheSharedFolder() {
        #expect(StatusText.text(.closed) == "No library open")
        #expect(StatusText.text(.ok(lastIncoming: nil)) == "Shared · up to date")
        #expect(StatusText.text(.saving) == "Shared · saving…")
        #expect(StatusText.text(.offline) == "Shared · folder offline")
        #expect(StatusText.text(.error("boom")) == "Shared folder: boom")
        #expect(StatusText.text(.ok(lastIncoming: Date(timeIntervalSince1970: 0))).hasPrefix("Shared · up to date · last update "))
        #expect(StatusText.isWarning(.offline) && StatusText.isWarning(.error("x")) && !StatusText.isWarning(.saving))
    }

    @Test func firstRunIsShownUntilAFolderIsOpen() async throws {
        let m = model()
        await m.start()
        #expect(m.needsFolder)
        await m.openLibrary(try TestLibrary.make())
        #expect(!m.needsFolder)
    }

    @Test func aFailedOpenKeepsFirstRunAndExplainsWhy() async throws {
        let m = model()
        let missing = FileManager.default.temporaryDirectory.appendingPathComponent("nope-\(UUID().uuidString)")
        await m.openLibrary(missing)
        #expect(m.needsFolder && m.lastError?.contains("isn't available") == true)
    }
}
