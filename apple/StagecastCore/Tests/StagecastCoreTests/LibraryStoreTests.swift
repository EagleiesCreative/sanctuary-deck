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

@MainActor @Suite struct LibraryStoreReviewTests {
    func song(_ id: String, _ title: String) -> String { #"{"id":"\#(id)","title":"\#(title)","author":"","slides":[{"id":"s","label":"","text":"x"}]}"# }
    func waitUntil(_ timeout: Double = 8, _ condition: () -> Bool) async -> Bool {
        let end = Date().addingTimeInterval(timeout)
        while Date() < end { if condition() { return true }; try? await Task.sleep(for: .milliseconds(40)) }
        return condition()
    }

    // Critical C1: two quick saves after another computer's edit must not overwrite it.
    @Test func twoQuickSavesAfterAnotherComputersEditNeverOverwriteIt() async throws {
        let root = try Fixtures.windowsFolderCopy()
        let a = LibraryStore(machine: "test")
        try await a.open(folder: root, watch: false)
        let other = LibraryFolder(root: root)
        let hash = try other.open().items.first { $0.id == "song-plain" }!.hash
        _ = try other.write(kind: .song, id: "song-plain", json: song("song-plain", "Theirs"), base: hash, machine: "pc")
        var mine = a.songs.first { $0.id == "song-plain" }!
        mine.title = "Mine1"; a.save(song: mine)
        mine.title = "Mine2"; a.save(song: mine)                     // queued behind the first, before it has been answered
        await a.flush()
        #expect(await waitUntil { a.conflicts.count == 2 })
        let onDisk = try String(contentsOf: root.appendingPathComponent("songs/song-plain.json"), encoding: .utf8)
        #expect(onDisk.contains("Theirs") && !onDisk.contains("Mine"))
        #expect(a.songs.first { $0.id == "song-plain" }?.title == "Theirs")
        #expect(Set(a.conflicts.map { $0.json.contains("Mine1") ? "1" : "2" }) == ["1", "2"])    // both of our edits survive as copies
    }

    @Test func aQueuedDeleteAfterAConflictIsDropped() async throws {
        let root = try Fixtures.windowsFolderCopy()
        let a = LibraryStore(machine: "test")
        try await a.open(folder: root, watch: false)
        let other = LibraryFolder(root: root)
        let hash = try other.open().items.first { $0.id == "song-plain" }!.hash
        _ = try other.write(kind: .song, id: "song-plain", json: song("song-plain", "Theirs"), base: hash, machine: "pc")
        var mine = a.songs.first { $0.id == "song-plain" }!
        mine.title = "Mine"; a.save(song: mine)
        a.delete(songID: "song-plain")
        await a.flush()
        #expect(FileManager.default.fileExists(atPath: root.appendingPathComponent("songs/song-plain.json").path))
    }

    @Test func anIncomingChangeForAFileWithAWriteInFlightIsIgnored() async throws {
        let root = try Fixtures.windowsFolderCopy()
        let a = LibraryStore(machine: "test")
        try await a.open(folder: root, watch: false)
        var mine = a.songs.first { $0.id == "song-plain" }!
        mine.title = "Mine"
        a.save(song: mine)                                            // now queued / in flight
        a.handle(.item(kind: .song, id: "song-plain", json: song("song-plain", "Theirs"), hash: "h"))
        #expect(a.songs.first { $0.id == "song-plain" }?.title == "Mine")
        await a.flush()
        a.handle(.item(kind: .song, id: "song-plain", json: song("song-plain", "Theirs"), hash: "h"))
        #expect(a.songs.first { $0.id == "song-plain" }?.title == "Theirs")           // nothing pending any more: it is applied
    }

    // Important I4: a failing write backs off instead of spinning.
    @Test func aFailingWriteIsNotRetriedInATightLoop() async throws {
        let root = try Fixtures.windowsFolderCopy()
        let a = LibraryStore(machine: "test")
        try await a.open(folder: root, watch: false)
        let songs = root.appendingPathComponent("songs").path
        try FileManager.default.setAttributes([.posixPermissions: 0o555], ofItemAtPath: songs)
        defer { try? FileManager.default.setAttributes([.posixPermissions: 0o755], ofItemAtPath: songs) }
        var mine = a.songs.first { $0.id == "song-plain" }!
        mine.title = "Mine"; a.save(song: mine)
        try await Task.sleep(for: .seconds(1.5))
        #expect(a.writeAttempts <= 2)
        if case .error = a.status {} else { Issue.record("status \(a.status)") }
        a.close()
    }

    // Important (re-graded M6): a failed change of folder keeps the old one open and saving.
    @Test func aFailedChangeOfFolderKeepsSavingToTheOldOne() async throws {
        let root = try Fixtures.windowsFolderCopy()
        let a = LibraryStore(machine: "test")
        try await a.open(folder: root, watch: false)
        let missing = FileManager.default.temporaryDirectory.appendingPathComponent("nope-\(UUID().uuidString)")
        await #expect(throws: LibraryError.self) { try await a.open(folder: missing, watch: false) }
        #expect(a.folderURL == root && a.status == .ok(lastIncoming: nil) && a.songs.count == 2)
        var mine = a.songs.first { $0.id == "song-plain" }!
        mine.title = "Still saved"; a.save(song: mine)
        await a.flush()
        #expect(try String(contentsOf: root.appendingPathComponent("songs/song-plain.json"), encoding: .utf8).contains("Still saved"))
    }

    @Test func changingFolderFlushesQueuedWritesToTheOldFolderFirst() async throws {
        let first = try Fixtures.windowsFolderCopy()
        let second = try Fixtures.windowsFolderCopy()
        let a = LibraryStore(machine: "test")
        try await a.open(folder: first, watch: false)
        var mine = a.songs.first { $0.id == "song-plain" }!
        mine.title = "Before switching"; a.save(song: mine)
        try await a.open(folder: second, watch: false)
        #expect(try String(contentsOf: first.appendingPathComponent("songs/song-plain.json"), encoding: .utf8).contains("Before switching"))
        #expect(a.folderURL == second && a.songs.first { $0.id == "song-plain" }?.title == "Plain")
    }
}
