import Foundation
import Testing
@testable import StagecastCore

@Suite struct FolderWatcherTests {
    func openedCopy() throws -> (LibraryFolder, URL) {
        let root = try Fixtures.windowsFolderCopy()
        let folder = LibraryFolder(root: root)
        _ = try folder.open()
        return (folder, root)
    }
    func song(_ id: String) -> String { #"{"id":"\#(id)","title":"T","author":"","slides":[]}"# }

    /// True if a change matching `match` arrives within `timeout` seconds.
    func sees(_ stream: AsyncStream<Change>, within timeout: Double, _ match: @escaping @Sendable (Change) -> Bool) async -> Bool {
        await withTaskGroup(of: Bool.self) { group in
            group.addTask { for await c in stream where match(c) { return true }; return false }
            group.addTask { try? await Task.sleep(for: .seconds(timeout)); return false }
            let first = await group.next() ?? false
            group.cancelAll()
            return first
        }
    }

    @Test func reportsAFileWrittenBySomeoneElse() async throws {
        let (folder, root) = try openedCopy()
        let watcher = FolderWatcher(folder: folder)
        let stream = watcher.start()
        defer { watcher.stop() }
        try song("new1").write(to: root.appendingPathComponent("songs/new1.json"), atomically: true, encoding: .utf8)
        let got = await sees(stream, within: 8) {
            if case .item(.song, "new1", let json?, let hash?) = $0 { return json.contains("new1") && hash.count == 64 }
            return false
        }
        #expect(got)
    }

    @Test func ignoresOurOwnWrite() async throws {
        let (folder, _) = try openedCopy()
        let watcher = FolderWatcher(folder: folder)
        let stream = watcher.start()
        defer { watcher.stop() }
        _ = try folder.write(kind: .song, id: "mine", json: song("mine"), base: nil, machine: "m")
        let got = await sees(stream, within: 1.5) { if case .item = $0 { return true }; return false }
        #expect(!got)
    }

    @Test func conflictCopyReportsConflictsChanged() async throws {
        let (folder, root) = try openedCopy()
        let watcher = FolderWatcher(folder: folder)
        let stream = watcher.start()
        defer { watcher.stop() }
        try song("song-plain").write(to: root.appendingPathComponent("songs/song-plain.conflict-pc-1.json"), atomically: true, encoding: .utf8)
        #expect(await sees(stream, within: 8) { $0 == .conflictsChanged })
    }

    @Test func deletedFileReportsNilJSON() async throws {
        let (folder, root) = try openedCopy()
        let watcher = FolderWatcher(folder: folder)
        let stream = watcher.start()
        defer { watcher.stop() }
        try FileManager.default.removeItem(at: root.appendingPathComponent("songs/song-plain.json"))
        #expect(await sees(stream, within: 8) { $0 == .item(kind: .song, id: "song-plain", json: nil, hash: nil) })
    }
}
