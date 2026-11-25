import Foundation
import StagecastCore
import Testing
@testable import StagecastMac

/// A small library folder made in code: songs a (2 slides) and b (1 slide), and one service "Sun" listing both.
enum TestLibrary {
    static func song(_ id: String, _ title: String, _ texts: [String], advance: (seconds: Double, loop: Bool)? = nil) -> String {
        let slides = texts.enumerated().map { #"{"id":"\#(id)-\#($0.offset)","label":"L\#($0.offset)","text":"\#($0.element)"}"# }.joined(separator: ",")
        let adv = advance.map { #","advance":{"seconds":\#($0.seconds),"loop":\#($0.loop)}"# } ?? ""
        return #"{"id":"\#(id)","title":"\#(title)","author":"","slides":[\#(slides)]\#(adv)}"#
    }
    static func make(withContent: Bool = true, songA: String? = nil) throws -> URL {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent("lib-\(UUID().uuidString)")
        for d in ["songs", "services", "trash"] { try FileManager.default.createDirectory(at: root.appendingPathComponent(d), withIntermediateDirectories: true) }
        try #"{"format": 1}"#.write(to: root.appendingPathComponent("stagecast-library.json"), atomically: true, encoding: .utf8)
        if withContent {
            try (songA ?? song("a", "Alpha", ["a text 0", "a text 1"])).write(to: root.appendingPathComponent("songs/a.json"), atomically: true, encoding: .utf8)
            try song("b", "Beta", ["b text 0"]).write(to: root.appendingPathComponent("songs/b.json"), atomically: true, encoding: .utf8)
            try #"{"id":"sun","name":"Sun","date":"2099-01-01","updatedAt":1,"items":[{"id":"ia","songId":"a"},{"id":"ib","songId":"b"}]}"#
                .write(to: root.appendingPathComponent("services/sun.json"), atomically: true, encoding: .utf8)
        }
        return root
    }
}

@MainActor @Suite struct AppModelTests {
    func model() -> AppModel { AppModel(defaults: UserDefaults(suiteName: "test-\(UUID().uuidString)")!, machine: "test") }
    func waitUntil(_ timeout: Double = 8, _ condition: () -> Bool) async -> Bool {
        let end = Date().addingTimeInterval(timeout)
        while Date() < end { if condition() { return true }; try? await Task.sleep(for: .milliseconds(40)) }
        return condition()
    }

    @Test func opensALibraryAndShowsItsFirstService() async throws {
        let m = model()
        await m.openLibrary(try TestLibrary.make())
        #expect(m.shownServiceID == "sun" && m.shownItems.map(\.id) == ["ia", "ib"] && m.library.songs.count == 2)
        #expect(m.frame == Frame.empty)
    }

    @Test func goLiveBuildsAFrameAndCallsOnFrame() async throws {
        let m = model()
        var frames: [Frame] = []
        m.onFrame = { frames.append($0) }
        await m.openLibrary(try TestLibrary.make())
        m.goLive(item: 0, slide: 0)
        #expect(frames.last?.text == "a text 0" && frames.last?.nextText == "a text 1" && m.frame.songTitle == "Alpha")
        m.next(); m.next()
        #expect(m.frame.text == "b text 0" && frames.count >= 3)
        m.toggleBlackout()
        #expect(m.frame.blackout)
    }

    @Test func nextAtTheEndOfTheListDoesNothing() async throws {
        let m = model()
        await m.openLibrary(try TestLibrary.make())
        m.goLive(item: 1, slide: 0)
        m.next()
        #expect(m.show.item == 1 && m.frame.text == "b text 0")
    }

    @Test func liveSongEditedElsewhereKeepsTheScreenUntilTheNextMove() async throws {
        let root = try TestLibrary.make()
        let m = model()
        await m.openLibrary(root)
        m.goLive(item: 0, slide: 0)
        let other = LibraryFolder(root: root)
        let snap = try other.open()
        let hash = snap.items.first { $0.id == "a" }!.hash
        _ = try other.write(kind: .song, id: "a", json: TestLibrary.song("a", "Alpha 2", ["NEW 0", "NEW 1"]), base: hash, machine: "pc")
        #expect(await waitUntil { m.library.songs.first { $0.id == "a" }?.title == "Alpha 2" })
        #expect(m.frame.text == "a text 0" && m.show.held?.title == "Alpha")     // the screen did not jump
        m.next()
        #expect(m.frame.text == "NEW 1" && m.show.held == nil)
    }

    @Test func removingTheLiveItemClearsTheFrame() async throws {
        let m = model()
        await m.openLibrary(try TestLibrary.make())
        m.goLive(item: 0, slide: 1)
        m.removeItem(0)
        #expect(m.show.item == -1 && m.frame.text == "" && m.shownItems.map(\.id) == ["ib"])
        await m.library.flush()
        #expect(m.library.services.first?.items.count == 1)
    }

    @Test func movingAnItemAboveTheLiveOneKeepsItLive() async throws {
        let m = model()
        await m.openLibrary(try TestLibrary.make())
        m.goLive(item: 0, slide: 0)
        m.moveItem(0, to: 1)
        #expect(m.show.item == 1 && m.frame.text == "a text 0" && m.shownItems.map(\.id) == ["ib", "ia"])
    }

    @Test func emptyLibraryHasNoServiceAndEveryActionIsSafe() async throws {
        let m = model()
        await m.openLibrary(try TestLibrary.make(withContent: false))
        #expect(m.shownServiceID == "" && m.shownItems.isEmpty)
        m.next(); m.prev(); m.goLive(item: 0, slide: 0); m.clearSlide(); m.toggleBlackout(); m.toggleClear()
        m.removeItem(0); m.moveItem(0, to: 1)
        #expect(m.show.item == -1)
        m.addSection()                                  // the first edit creates the first service
        #expect(m.shownServiceID != "" && m.shownItems.count == 1)
        await m.library.flush()
        #expect(m.library.services.count == 1)
    }

    @Test func newServiceIsSavedAndShown() async throws {
        let root = try TestLibrary.make()
        let m = model()
        await m.openLibrary(root)
        m.newService(name: "Evening", date: "2099-02-02")
        await m.library.flush()
        #expect(m.library.services.contains { $0.name == "Evening" } && m.shownItems.isEmpty && m.shownServiceID != "sun")
        let files = try FileManager.default.contentsOfDirectory(atPath: root.appendingPathComponent("services").path)
        #expect(files.count == 2)
        m.selectService("sun")
        #expect(m.shownItems.count == 2)
    }

    @Test func addingASongToTheShownService() async throws {
        let m = model()
        await m.openLibrary(try TestLibrary.make())
        m.addToPlaylist(songID: "b", at: 0)
        #expect(m.shownItems.map(\.songId) == ["b", "a", "b"] && m.show.selected == 0)
    }

    @Test func folderAccessRemembersRestoresAndKeepsAMissingFolderForLater() throws {
        let defaults = UserDefaults(suiteName: "test-\(UUID().uuidString)")!
        #expect(FolderAccess.restore(defaults: defaults) == .none)
        let root = try TestLibrary.make(withContent: false)
        try FolderAccess.remember(root, defaults: defaults)
        guard case .ready(let url) = FolderAccess.restore(defaults: defaults) else { Issue.record("expected ready"); return }
        #expect(url.standardizedFileURL.path == root.standardizedFileURL.path)
        try FileManager.default.removeItem(at: root)          // an unmounted drive or a Drive folder that has not started yet
        guard case .unavailable = FolderAccess.restore(defaults: defaults) else { Issue.record("expected unavailable"); return }
        #expect(defaults.data(forKey: "libraryBookmark") != nil)   // never forgotten automatically
        let parent = FileManager.default.temporaryDirectory.appendingPathComponent("parent-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: parent, withIntermediateDirectories: true)
        let made = try FolderAccess.createNew(in: parent, named: "Church/Library")
        #expect(made.lastPathComponent == "Church-Library" && FileManager.default.fileExists(atPath: made.path))
    }

    // Important I3: starting twice (a second window) must not reset the live show, and a new folder clears the outputs.
    @Test func startingAgainDoesNotResetTheLiveShow() async throws {
        let d = UserDefaults(suiteName: "test-\(UUID().uuidString)")!
        let root = try TestLibrary.make()
        try FolderAccess.remember(root, defaults: d)
        let m = AppModel(defaults: d, machine: "t")
        await m.start()
        m.goLive(item: 0, slide: 1)
        await m.start()                                        // what a second window's task does
        #expect(m.show.item == 0 && m.show.slide == 1 && m.frame.text == "a text 1")
    }

    @Test func openingAnotherLibraryBlanksTheOutputsAndTheOperatorView() async throws {
        let m = model()
        var frames: [Frame] = []
        m.onFrame = { frames.append($0) }
        await m.openLibrary(try TestLibrary.make())
        m.goLive(item: 0, slide: 1)
        await m.openLibrary(try TestLibrary.make())
        #expect(m.show.item == -1 && frames.last == Frame.empty)
    }

    // Important I5: a library folder that is not there at launch is explained, and remembered.
    @Test func aMissingFolderAtLaunchIsExplainedAndTheBookmarkKept() async throws {
        let d = UserDefaults(suiteName: "test-\(UUID().uuidString)")!
        let root = try TestLibrary.make(withContent: false)
        try FolderAccess.remember(root, defaults: d)
        try FileManager.default.removeItem(at: root)
        let m = AppModel(defaults: d, machine: "t")
        await m.start()
        #expect(m.needsFolder && m.lastError?.contains("isn't available") == true && m.unavailablePath != nil)
        #expect(d.data(forKey: "libraryBookmark") != nil)
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        try FolderAccess.remember(root, defaults: d)
        await m.retryLibrary()
        #expect(!m.needsFolder && m.unavailablePath == nil && m.lastError == nil)
    }

    // Important I2: slide cards of the live song while another service is shown.
    @Test func clickingALiveSongsCardWhileAnotherServiceIsShownStaysInThatSong() async throws {
        let m = model()
        await m.openLibrary(try TestLibrary.make())
        m.goLive(item: 0, slide: 0)
        m.newService(name: "Evening", date: "2099-02-02")      // now another service is shown; Alpha stays live
        #expect(m.show.selected == -1 && !m.ctx.liveOnShown(m.show))
        m.openSlide(1, item: m.show.item, fromLive: true)
        #expect(m.frame.songTitle == "Alpha" && m.frame.text == "a text 1" && m.show.serviceID == "sun")
        let cards = ShowCards.cards(for: m.ctx.liveSong(m.show), item: m.show.item, show: m.show, liveHere: true)
        #expect(cards.map(\.isLive) == [false, true])
        m.addToPlaylist(songID: "b")                           // a highlighted entry of the SHOWN service is never marked live by index
        let shownCards = ShowCards.cards(for: m.selectedSong, item: m.show.selected, show: m.show, liveHere: m.ctx.liveOnShown(m.show))
        #expect(shownCards.allSatisfy { !$0.isLive })
    }
}
