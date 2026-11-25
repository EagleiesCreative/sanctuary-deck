import Foundation
import Testing
@testable import StagecastCore

@Suite struct FolderReadTests {
    func tempDir() throws -> URL {
        let d = FileManager.default.temporaryDirectory.appendingPathComponent("stagecast-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: d, withIntermediateDirectories: true)
        return d
    }
    func put(_ root: URL, _ rel: String, _ text: String) throws {
        let url = root.appendingPathComponent(rel)
        try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
        try text.write(to: url, atomically: true, encoding: .utf8)
    }
    func exists(_ root: URL, _ rel: String) -> Bool { FileManager.default.fileExists(atPath: root.appendingPathComponent(rel).path) }

    @Test func emptyFolderIsSetUp() throws {
        let root = try tempDir()
        let snap = try LibraryFolder(root: root).open()
        #expect(snap.items.isEmpty && snap.conflicts.isEmpty)
        #expect(try String(contentsOf: root.appendingPathComponent("stagecast-library.json"), encoding: .utf8) == "{\n  \"format\": 1\n}")
        for d in ["songs", "services", "trash"] { #expect(exists(root, d)) }
    }

    @Test func readsWindowsFolder() throws {
        let root = try Fixtures.windowsFolderCopy()
        let snap = try LibraryFolder(root: root).open()
        #expect(snap.items.map { "\($0.kind.rawValue):\($0.id)" } == ["song:song-amazing", "song:song-plain", "service:svc-1", "look:look"])
        #expect(snap.items.allSatisfy { $0.hash.count == 64 })
    }

    @Test func readsItemsAndConflictCopies() throws {
        let root = try Fixtures.windowsFolderCopy()
        try put(root, "songs/song-plain.conflict-mac-100.json", #"{"id":"song-plain","title":"Other","slides":[]}"#)
        let snap = try LibraryFolder(root: root).open()
        #expect(snap.items.count == 4)
        #expect(snap.conflicts.count == 1)
        #expect(snap.conflicts[0].file == "song-plain.conflict-mac-100.json" && snap.conflicts[0].id == "song-plain" && snap.conflicts[0].kind == .song)
    }

    @Test func ignoresSyncLitter() throws {
        let root = try tempDir()
        try put(root, "songs/.DS_Store", "x")
        try put(root, "songs/~$a.json", #"{"id":"a","title":"A","slides":[]}"#)
        try put(root, "songs/a.json.tmp", #"{"id":"a","title":"A","slides":[]}"#)
        try put(root, "songs/desktop.ini", "x")
        try put(root, "songs/notes.txt", "x")
        let snap = try LibraryFolder(root: root).open()
        #expect(snap.items.isEmpty && snap.conflicts.isEmpty)
    }

    @Test func newerFormatIsRefused() throws {
        let root = try tempDir()
        try put(root, "stagecast-library.json", #"{"format": 2}"#)
        do {
            _ = try LibraryFolder(root: root).open()
            Issue.record("expected an error")
        } catch let e as LibraryError {
            #expect(e.message.contains("newer Stagecast"))
        }
        #expect(!exists(root, "songs") && !exists(root, "trash"))
    }

    @Test func missingFolderIsAnError() throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent("nope-\(UUID().uuidString)")
        do { _ = try LibraryFolder(root: root).open(); Issue.record("expected an error") }
        catch let e as LibraryError { #expect(e.message.contains("isn't available")) }
    }

    @Test func halfDownloadedFileIsSkipped() throws {
        let root = try Fixtures.windowsFolderCopy()
        try put(root, "songs/b2.json", #"{"id":"b"#)
        try put(root, "songs/empty.json", "")
        let snap = try LibraryFolder(root: root).open()
        #expect(snap.items.count == 4 && snap.conflicts.isEmpty)
    }

    @Test func mismatchedIdIsACopy() throws {
        let root = try tempDir()
        try put(root, "songs/x.json", #"{"id":"y","title":"Y","slides":[]}"#)
        let snap = try LibraryFolder(root: root).open()
        #expect(snap.items.isEmpty)
        #expect(snap.conflicts.map(\.id) == ["y"] && snap.conflicts[0].file == "x.json")
    }

    @Test func unsafeInnerIdIsSkipped() throws {
        let root = try tempDir()
        try put(root, "songs/evil.json", #"{"id":"../evil","title":"E","slides":[]}"#)
        let snap = try LibraryFolder(root: root).open()
        #expect(snap.items.isEmpty && snap.conflicts.isEmpty)
    }

    @Test func machineNameSanitises() {
        #expect(machineName(from: "Dan's MacBook Pro") == "Dan-s-MacBook-Pro")
        #expect(machineName(from: "") == "computer")
        #expect(machineName(from: "  ") == "computer")
        #expect(machineName(from: String(repeating: "a", count: 40)).count == 24)
    }

    @Test func idValidity() {
        #expect(isValidID("a-1") && isValidID(String(repeating: "a", count: 64)))
        #expect(!isValidID("") && !isValidID(String(repeating: "a", count: 65)) && !isValidID("../x") && !isValidID("a/b") && !isValidID("a_b") && !isValidID("é"))
    }
}
