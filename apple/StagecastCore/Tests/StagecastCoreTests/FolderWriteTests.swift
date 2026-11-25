import Foundation
import Testing
@testable import StagecastCore

@Suite struct FolderWriteTests {
    func openEmpty() throws -> (LibraryFolder, URL) {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent("stagecast-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        let folder = LibraryFolder(root: root)
        _ = try folder.open()
        return (folder, root)
    }
    func song(_ id: String, _ title: String = "T") -> String { #"{"id":"\#(id)","title":"\#(title)","author":"","slides":[]}"# }
    func text(_ root: URL, _ rel: String) -> String? { try? String(contentsOf: root.appendingPathComponent(rel), encoding: .utf8) }
    func hash(of result: WriteResult) -> String {
        guard case .written(let h) = result else { Issue.record("expected .written, got \(result)"); return "" }
        return h
    }

    @Test func writesNewThenMatchingBaseThenRefusesStaleBase() throws {
        let (f, root) = try openEmpty()
        let h1 = hash(of: try f.write(kind: .song, id: "a1", json: song("a1", "One"), base: nil, machine: "test"))
        let h2 = hash(of: try f.write(kind: .song, id: "a1", json: song("a1", "Two"), base: h1, machine: "test"))
        #expect(h1 != h2)
        let stale = try f.write(kind: .song, id: "a1", json: song("a1", "Three"), base: h1, machine: "test")
        guard case .conflict(let theirsJSON, let theirsHash, let copy) = stale else { Issue.record("expected conflict"); return }
        #expect(copy.hasPrefix("a1.conflict-test-") && copy.hasSuffix(".json"))
        #expect(theirsHash == h2 && theirsJSON?.contains("Two") == true)
        #expect(text(root, "songs/a1.json")?.contains("Two") == true)
        #expect(text(root, "songs/\(copy)")?.contains("Three") == true)
    }

    @Test func unknownExistingFileIsNotOverwrittenWithoutBase() throws {
        let (f, root) = try openEmpty()
        try song("a1", "Theirs").write(to: root.appendingPathComponent("songs/a1.json"), atomically: true, encoding: .utf8)
        let r = try f.write(kind: .song, id: "a1", json: song("a1", "Mine"), base: nil, machine: "test")
        guard case .conflict = r else { Issue.record("expected conflict"); return }
        #expect(text(root, "songs/a1.json")?.contains("Theirs") == true)
    }

    @Test func rejectsUnsafeIDs() throws {
        let (f, root) = try openEmpty()
        for id in ["../x", "a/b", "", String(repeating: "a", count: 65)] {
            #expect(throws: LibraryError.self) { try f.write(kind: .song, id: id, json: song(id), base: nil, machine: "m") }
        }
        #expect(throws: LibraryError.self) { try f.write(kind: .song, id: "a1", json: song("other"), base: nil, machine: "m") }
        #expect(throws: LibraryError.self) { try f.write(kind: .song, id: "a1", json: "{nope", base: nil, machine: "m") }
        #expect(!FileManager.default.fileExists(atPath: root.deletingLastPathComponent().appendingPathComponent("x.json").path))
    }

    @Test func deleteMovesToTrashUnlessChanged() throws {
        let (f, root) = try openEmpty()
        let h1 = hash(of: try f.write(kind: .song, id: "a1", json: song("a1"), base: nil, machine: "m"))
        let h2 = hash(of: try f.write(kind: .song, id: "a1", json: song("a1", "Changed"), base: h1, machine: "m"))
        let refused = try f.delete(kind: .song, id: "a1", base: h1)
        guard case .conflict(_, let theirs, let copy) = refused else { Issue.record("expected conflict"); return }
        #expect(theirs == h2 && copy.isEmpty && text(root, "songs/a1.json") != nil)
        let done = try f.delete(kind: .song, id: "a1", base: h2)
        #expect(done == .written(hash: ""))
        #expect(text(root, "songs/a1.json") == nil)
        let trashed = try FileManager.default.contentsOfDirectory(atPath: root.appendingPathComponent("trash").path)
        #expect(trashed.count == 1 && trashed[0].hasPrefix("song-a1-") && trashed[0].hasSuffix(".json"))
    }

    @Test func eachResolveChoice() throws {
        let (f, root) = try openEmpty()
        _ = try f.write(kind: .song, id: "a1", json: song("a1", "Mine"), base: nil, machine: "m")
        func plantCopy(_ name: String, title: String) throws {
            try song("a1", title).write(to: root.appendingPathComponent("songs/\(name)"), atomically: true, encoding: .utf8)
        }
        try plantCopy("a1.conflict-pc-1.json", title: "Copy1")
        try f.resolve(kind: .song, file: "a1.conflict-pc-1.json", choice: .keepItem, newID: nil)
        #expect(text(root, "songs/a1.json")?.contains("Mine") == true && text(root, "songs/a1.conflict-pc-1.json") == nil)

        try plantCopy("a1.conflict-pc-2.json", title: "Copy2")
        try f.resolve(kind: .song, file: "a1.conflict-pc-2.json", choice: .useCopy, newID: nil)
        #expect(text(root, "songs/a1.json")?.contains("Copy2") == true && text(root, "songs/a1.conflict-pc-2.json") == nil)

        try plantCopy("a1.conflict-pc-3.json", title: "Copy3")
        try f.resolve(kind: .song, file: "a1.conflict-pc-3.json", choice: .keepBoth, newID: "b2")
        #expect(text(root, "songs/b2.json")?.contains("Copy3 (copy)") == true && text(root, "songs/b2.json")?.contains("\"id\": \"b2\"") == true)
        #expect(text(root, "songs/a1.json")?.contains("Copy2") == true)

        try #"{"theme":{},"presets":[]}"#.write(to: root.appendingPathComponent("look.conflict-pc-9.json"), atomically: true, encoding: .utf8)
        #expect(throws: LibraryError.self) { try f.resolve(kind: .look, file: "look.conflict-pc-9.json", choice: .keepBoth, newID: "z") }
        #expect(throws: LibraryError.self) { try f.resolve(kind: .song, file: "../look.json", choice: .keepItem, newID: nil) }
        #expect(throws: LibraryError.self) { try f.resolve(kind: .song, file: "a1.json", choice: .keepItem, newID: nil) }
    }

    @Test func writtenFileIsPrettySortedAndAtomic() throws {
        let (f, root) = try openEmpty()
        _ = try f.write(kind: .song, id: "a1", json: #"{"title":"T","id":"a1","slides":[],"author":"é\n"}"#, base: nil, machine: "m")
        #expect(text(root, "songs/a1.json") == "{\n  \"author\": \"é\\n\",\n  \"id\": \"a1\",\n  \"slides\": [],\n  \"title\": \"T\"\n}")
        let names = try FileManager.default.contentsOfDirectory(atPath: root.appendingPathComponent("songs").path)
        #expect(names == ["a1.json"])
    }

    @Test func writesTheLook() throws {
        let (f, root) = try openEmpty()
        let r = try f.write(kind: .look, id: "look", json: #"{"theme":{},"presets":[]}"#, base: nil, machine: "m")
        _ = hash(of: r)
        #expect(text(root, "look.json") != nil)
    }

    @Test func readOnlyFolderFailsWriteButStillReads() throws {
        let (f, root) = try openEmpty()
        _ = try f.write(kind: .song, id: "a1", json: song("a1"), base: nil, machine: "m")
        let songs = root.appendingPathComponent("songs").path
        try FileManager.default.setAttributes([.posixPermissions: 0o555], ofItemAtPath: songs)
        defer { try? FileManager.default.setAttributes([.posixPermissions: 0o755], ofItemAtPath: songs) }
        #expect(throws: LibraryError.self) { try f.write(kind: .song, id: "a2", json: song("a2"), base: nil, machine: "m") }
        #expect(try f.open().items.map(\.id) == ["a1"])
    }
}

@Suite struct ConflictCopyNameTests {
    @Test func twoConflictCopiesMadeInTheSameSecondAreBothKept() throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent("stagecast-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        let f = LibraryFolder(root: root)
        _ = try f.open()
        func song(_ t: String) -> String { #"{"id":"a1","title":"\#(t)","author":"","slides":[]}"# }
        _ = try f.write(kind: .song, id: "a1", json: song("Theirs"), base: nil, machine: "m")
        for mine in ["Mine1", "Mine2", "Mine3"] {
            guard case .conflict = try f.write(kind: .song, id: "a1", json: song(mine), base: "stale", machine: "m") else { Issue.record("expected conflict"); return }
        }
        let copies = f.conflicts()
        #expect(copies.count == 3 && Set(copies.map(\.file)).count == 3)
        #expect(Set(copies.map { $0.json.contains("Mine1") ? "1" : $0.json.contains("Mine2") ? "2" : "3" }) == ["1", "2", "3"])
        #expect(copies.allSatisfy { describeCopy(file: $0.file, modifiedSecs: 0).machine == "m" })
    }
}
