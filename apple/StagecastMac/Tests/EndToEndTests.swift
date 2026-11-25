import Foundation
import StagecastCore
import Testing
@testable import StagecastMac

@MainActor @Suite struct EndToEndTests {
    @Test func runAServiceFromStartToFinish() async throws {
        let root = try TestLibrary.make()
        let m = AppModel(defaults: UserDefaults(suiteName: "test-\(UUID().uuidString)")!, machine: "e2e")
        var pushed: [Frame] = []
        m.onFrame = { pushed.append($0) }
        await m.openLibrary(root)

        // Build a new service: both songs, in a section.
        m.newService(name: "Evening", date: "2099-03-03")
        m.addSection()
        m.addToPlaylist(songID: "a")
        m.addToPlaylist(songID: "b")
        #expect(m.shownItems.count == 3 && m.shownItems[0].header != nil)

        // Run it.
        m.select(item: 1)                                             // Next with nothing live starts at the highlighted song
        m.next()
        #expect(m.frame.songTitle == "Alpha" && m.frame.text == "a text 0" && m.frame.nextText == "a text 1")
        m.next()
        #expect(m.frame.text == "a text 1" && m.frame.nextText == "b text 0")
        m.next()
        #expect(m.frame.songTitle == "Beta" && m.frame.text == "b text 0" && m.frame.nextText == "")
        m.toggleBlackout()
        #expect(m.frame.blackout && m.frame.text == "b text 0")
        m.toggleBlackout()
        m.prev()
        #expect(m.frame.text == "a text 1" && !m.frame.blackout)
        m.clearSlide()
        #expect(m.frame.text == "" && m.show.item == -1)
        #expect(pushed.count >= 8 && pushed.last == m.frame)

        // It was all saved to the folder, and another computer sees it.
        await m.library.flush()
        let other = LibraryStore(machine: "other")
        try await other.open(folder: root, watch: false)
        let evening = try #require(other.services.first { $0.name == "Evening" })
        #expect(evening.items.map(\.songId) == [nil, "a", "b"] && evening.date == "2099-03-03")
        #expect(other.services.count == 2 && other.conflicts.isEmpty)
        #expect(m.library.status == .ok(lastIncoming: nil))
    }

    @Test func aTeammateEditingASongMidServiceDoesNotJumpTheScreen() async throws {
        let root = try TestLibrary.make()
        let m = AppModel(defaults: UserDefaults(suiteName: "test-\(UUID().uuidString)")!, machine: "e2e")
        await m.openLibrary(root)
        m.goLive(item: 0, slide: 0)
        let screen = m.frame
        let teammate = LibraryFolder(root: root)
        let hash = try teammate.open().items.first { $0.id == "a" }!.hash
        _ = try teammate.write(kind: .song, id: "a", json: TestLibrary.song("a", "Alpha (fixed)", ["fixed 0", "fixed 1"]), base: hash, machine: "pc")
        let end = Date().addingTimeInterval(8)
        while m.library.songs.first(where: { $0.id == "a" })?.title != "Alpha (fixed)", Date() < end { try await Task.sleep(for: .milliseconds(40)) }
        #expect(m.library.songs.first { $0.id == "a" }?.title == "Alpha (fixed)")
        #expect(m.frame == screen)
        m.next()
        #expect(m.frame.songTitle == "Alpha (fixed)" && m.frame.text == "fixed 1")
    }
}
