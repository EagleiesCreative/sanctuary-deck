import Foundation
import Testing
@testable import StagecastCore

@MainActor @Suite struct LibraryStoreTests {
    func waitUntil(_ timeout: Double = 8, _ condition: () -> Bool) async -> Bool {
        let end = Date().addingTimeInterval(timeout)
        while Date() < end { if condition() { return true }; try? await Task.sleep(for: .milliseconds(40)) }
        return condition()
    }
    func store() -> LibraryStore { LibraryStore(machine: "test") }
    func songJSON(_ id: String, _ title: String) -> String { #"{"id":"\#(id)","title":"\#(title)","author":"","slides":[{"id":"s","label":"","text":"x"}]}"# }
    func title(_ s: LibraryStore, _ id: String) -> String? { s.songs.first { $0.id == id }?.title }
    /// A second computer: its own `LibraryFolder` on the same folder, opened so it knows the current hashes.
    func otherComputer(_ root: URL) throws -> (LibraryFolder, [String: String]) {
        let f = LibraryFolder(root: root)
        let snap = try f.open()
        return (f, Dictionary(uniqueKeysWithValues: snap.items.map { ("\($0.kind.rawValue):\($0.id)", $0.hash) }))
    }

    @Test func openLoadsSongsServicesAndLook() async throws {
        let root = try Fixtures.windowsFolderCopy()
        let s = store()
        try await s.open(folder: root, watch: false)
        #expect(Set(s.songs.map(\.id)) == ["song-amazing", "song-plain"] && s.services.map(\.id) == ["svc-1"] && s.look.presets.count == 6)
        #expect(s.status == .ok(lastIncoming: nil) && s.conflicts.isEmpty)
    }

    @Test func saveWritesAndAnotherStoreSeesIt() async throws {
        let root = try Fixtures.windowsFolderCopy()
        let a = store()
        try await a.open(folder: root, watch: false)
        var song = a.songs.first { $0.id == "song-plain" }!
        song.title = "Renamed"
        a.save(song: song)
        await a.flush()
        let b = store()
        try await b.open(folder: root, watch: false)
        #expect(title(b, "song-plain") == "Renamed" && title(a, "song-plain") == "Renamed")
        // A second save on top of the first carries the new hash and is not a conflict.
        song.title = "Renamed again"
        a.save(song: song)
        await a.flush()
        #expect(a.conflicts.isEmpty && a.status == .ok(lastIncoming: nil))
    }

    @Test func savingANewSongAndAServiceAndDeletingASong() async throws {
        let root = try Fixtures.windowsFolderCopy()
        let a = store()
        try await a.open(folder: root, watch: false)
        a.save(song: try JSONDecoder().decode(Song.self, from: Data(songJSON("new1", "Fresh").utf8)))
        a.save(service: Service(id: "svc-2", name: "Evening", date: "2026-12-08", items: [], updatedAt: 1))
        a.delete(songID: "song-plain")
        await a.flush()
        let b = store()
        try await b.open(folder: root, watch: false)
        #expect(title(b, "new1") == "Fresh" && b.services.map(\.id).sorted() == ["svc-1", "svc-2"] && title(b, "song-plain") == nil)
        #expect(FileManager.default.fileExists(atPath: root.appendingPathComponent("trash").path))
    }

    @Test func incomingChangeFromAnotherComputerReplacesTheItemAndReports() async throws {
        let root = try Fixtures.windowsFolderCopy()
        let a = store()
        var before: [String] = [], after: [Set<String>] = []
        a.beforeIncoming = { kind, id in before.append("\(kind.rawValue):\(id) was \(a.songs.first { $0.id == id }?.title ?? "-")") }
        a.onIncoming = { after.append($0) }
        try await a.open(folder: root)
        let (other, hashes) = try otherComputer(root)
        _ = try other.write(kind: .song, id: "song-plain", json: songJSON("song-plain", "From the other"), base: hashes["song:song-plain"], machine: "pc")
        #expect(await waitUntil { title(a, "song-plain") == "From the other" })
        #expect(before == ["song:song-plain was Plain"] && after == [["song-plain"]])
        if case .ok(let last) = a.status { #expect(last != nil) } else { Issue.record("status \(a.status)") }
        a.close()
    }

    @Test func ownSaveIsNotReportedBack() async throws {
        let root = try Fixtures.windowsFolderCopy()
        let a = store()
        var reports = 0
        a.onIncoming = { _ in reports += 1 }
        try await a.open(folder: root)
        var song = a.songs.first { $0.id == "song-plain" }!
        song.title = "Mine"
        a.save(song: song)
        await a.flush()
        try await Task.sleep(for: .seconds(1.5))
        #expect(reports == 0 && title(a, "song-plain") == "Mine")
        a.close()
    }

    @Test func staleSaveBecomesAConflictAndTheirsIsAdopted() async throws {
        let root = try Fixtures.windowsFolderCopy()
        let a = store()
        try await a.open(folder: root, watch: false)
        let (other, hashes) = try otherComputer(root)
        _ = try other.write(kind: .song, id: "song-plain", json: songJSON("song-plain", "Theirs"), base: hashes["song:song-plain"], machine: "pc")
        var mine = a.songs.first { $0.id == "song-plain" }!
        mine.title = "Mine"
        a.save(song: mine)
        await a.flush()
        #expect(a.conflicts.count == 1 && a.conflicts[0].kind == .song && a.conflicts[0].id == "song-plain")
        #expect(title(a, "song-plain") == "Theirs")
        // Using the copy brings our version back and clears the list.
        a.resolve(a.conflicts[0], .useCopy)
        await a.flush()
        #expect(title(a, "song-plain") == "Mine" && a.conflicts.isEmpty)
    }

    @Test func keepBothMakesASeparateSong() async throws {
        let root = try Fixtures.windowsFolderCopy()
        let a = store()
        try await a.open(folder: root, watch: false)
        let (other, hashes) = try otherComputer(root)
        _ = try other.write(kind: .song, id: "song-plain", json: songJSON("song-plain", "Theirs"), base: hashes["song:song-plain"], machine: "pc")
        var mine = a.songs.first { $0.id == "song-plain" }!
        mine.title = "Mine"
        a.save(song: mine)
        await a.flush()
        a.resolve(a.conflicts[0], .keepBoth)
        await a.flush()
        #expect(a.songs.count == 3 && a.songs.contains { $0.title == "Mine (copy)" } && title(a, "song-plain") == "Theirs" && a.conflicts.isEmpty)
    }

    @Test func deletedElsewhereRemovesTheItem() async throws {
        let root = try Fixtures.windowsFolderCopy()
        let a = store()
        try await a.open(folder: root)
        let (other, hashes) = try otherComputer(root)
        _ = try other.delete(kind: .song, id: "song-plain", base: hashes["song:song-plain"])
        #expect(await waitUntil { title(a, "song-plain") == nil })
        a.close()
    }

    @Test func unreadableOrMismatchedIncomingFilesAreLeftAlone() {
        var songs = [try! JSONDecoder().decode(Song.self, from: Data(songJSON("a", "Keep").utf8))]
        var services: [Service] = []
        var look = LibraryLook(theme: .default, presets: [])
        #expect(!applyIncoming(songs: &songs, services: &services, look: &look, kind: .song, id: "a", json: "{nope"))
        #expect(!applyIncoming(songs: &songs, services: &services, look: &look, kind: .song, id: "a", json: songJSON("b", "Other id")))
        #expect(!applyIncoming(songs: &songs, services: &services, look: &look, kind: .service, id: "s", json: #"{"id":"s"}"#))
        #expect(songs.map(\.title) == ["Keep"])
        #expect(applyIncoming(songs: &songs, services: &services, look: &look, kind: .look, id: "look", json: nil))   // the look can't be deleted
        #expect(applyIncoming(songs: &songs, services: &services, look: &look, kind: .song, id: "a", json: nil) && songs.isEmpty)
    }

    @Test func folderGoingAwayShowsOfflineAndKeepsData() async throws {
        let root = try Fixtures.windowsFolderCopy()
        let a = store()
        try await a.open(folder: root)
        let moved = root.deletingLastPathComponent().appendingPathComponent("moved-\(UUID().uuidString)")
        try FileManager.default.moveItem(at: root, to: moved)
        #expect(await waitUntil(10) { a.status == .offline })
        #expect(a.songs.count == 2)
        a.close()
    }

    @Test func newerFormatFolderSetsAnErrorStatus() async throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent("stagecast-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        try #"{"format": 2}"#.write(to: root.appendingPathComponent("stagecast-library.json"), atomically: true, encoding: .utf8)
        let a = store()
        await #expect(throws: LibraryError.self) { try await a.open(folder: root, watch: false) }
        guard case .error(let message) = a.status else { Issue.record("status \(a.status)"); return }
        #expect(message.contains("newer Stagecast") && a.songs.isEmpty)
    }
}
