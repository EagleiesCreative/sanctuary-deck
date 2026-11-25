import Foundation
import Testing
@testable import StagecastCore

/// Findings from the whole-branch review, each pinned by a test that failed first.
@Suite struct ReviewFixTests {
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
    func roundTrip<T: Codable>(_ type: T.Type, _ json: String) throws -> (JSONValue, JSONValue) {
        let model = try JSONDecoder().decode(type, from: Data(json.utf8))
        return (try JSONDecoder().decode(JSONValue.self, from: JSONEncoder().encode(model)), try JSONValue.parse(json))
    }

    // Important 1: a half-written look is skipped like any other half-written file.
    @Test func halfWrittenLookAndLookCopyAreSkipped() throws {
        let root = try tempDir()
        try put(root, "look.json", #"{"theme":{"si"#)
        try put(root, "look.conflict-x-1.json", "")
        let folder = LibraryFolder(root: root)
        let snap = try folder.open()
        #expect(snap.items.isEmpty && snap.conflicts.isEmpty)
        #expect(FolderWatcher(folder: folder).scanChanges().isEmpty)
    }

    // Important 4: a corrupt marker is not a crash.
    @Test func hugeOrFractionalFormatDoesNotCrash() throws {
        for marker in [#"{"format": 1e300}"#, #"{"format": 2.5}"#, #"{"format": -3}"#, #"{"format": "x"}"#] {
            let root = try tempDir()
            try put(root, "stagecast-library.json", marker)
            _ = try LibraryFolder(root: root).open()
        }
    }

    // Important 6: "until 10:00" is 10:00 on the wall clock, even on the day clocks change.
    @Test func untilTimeFollowsTheWallClockAcrossDST() {
        var ny = Calendar(identifier: .gregorian)
        ny.timeZone = TimeZone(identifier: "America/New_York")!
        let now = ny.date(from: DateComponents(year: 2026, month: 3, day: 8, hour: 0, minute: 30))!.timeIntervalSince1970 * 1000
        let ends = Date(timeIntervalSince1970: untilEndsAt("10:00", now: now, calendar: ny) / 1000)
        let c = ny.dateComponents([.year, .month, .day, .hour, .minute], from: ends)
        #expect(c.day == 8 && c.hour == 10 && c.minute == 0)
        #expect(untilEndsAt("25:00", now: now, calendar: ny) > now)
    }

    // Important 7 (promoted from Minor 3): typing a huge number is not a crash.
    @Test func hugeAdvanceValueDoesNotCrash() {
        #expect(advanceSeconds("1e300") == 1_000_000_000)
        #expect(advanceSeconds("nan") == nil && advanceSeconds("inf") == nil)
    }

    // Important 3: our own writes are never reported back as another computer's change.
    @Test func ownWritesAreNotReportedWhileScanning() async throws {
        let root = try tempDir()
        let folder = LibraryFolder(root: root)
        _ = try folder.open()
        let watcher = FolderWatcher(folder: folder)
        let stop = ManagedFlag()
        let scanner = Task.detached {
            var seen = 0
            while !stop.isSet { usleep(100); seen += watcher.scanChanges().filter { if case .item = $0 { return true }; return false }.count }
            return seen
        }
        for i in 0..<400 {
            let id = "s\(i % 20)"
            let body = #"{"id":"\#(id)","title":"v\#(i)","slides":[]}"#
            _ = try folder.write(kind: .song, id: id, json: body, base: nil, machine: "m")
        }
        stop.set()
        #expect(await scanner.value == 0)
    }

    // Important 5: a dropped watcher cleans up, and a second start replaces the first.
    @Test func droppedWatcherFinishesItsStream() async throws {
        let root = try tempDir()
        let folder = LibraryFolder(root: root)
        _ = try folder.open()
        var watcher: FolderWatcher? = FolderWatcher(folder: folder)
        let stream = watcher!.start()
        watcher = nil
        let ended = await withTaskGroup(of: Bool.self) { g in
            g.addTask { for await _ in stream {}; return true }
            g.addTask { try? await Task.sleep(for: .seconds(3)); return false }
            let r = await g.next() ?? false
            g.cancelAll()
            return r
        }
        #expect(ended)
    }

    @Test func startingTwiceFinishesTheFirstStream() async throws {
        let root = try tempDir()
        let folder = LibraryFolder(root: root)
        _ = try folder.open()
        let watcher = FolderWatcher(folder: folder)
        defer { watcher.stop() }
        let first = watcher.start()
        _ = watcher.start()
        let ended = await withTaskGroup(of: Bool.self) { g in
            g.addTask { for await _ in first {}; return true }
            g.addTask { try? await Task.sleep(for: .seconds(3)); return false }
            let r = await g.next() ?? false
            g.cancelAll()
            return r
        }
        #expect(ended)
    }

    // Important 2: data a newer Windows build wrote in a shape we don't understand is written back unchanged.
    @Test func unreadableKnownFieldsAreWrittenBackUnchanged() throws {
        let json = """
        {"id":"a","title":"T","author":"","advance":{"loop":true},
         "slides":[{"id":"s1","label":"L","text":"x","footer":{"rich":true},"frame":{"x":1,"y":2,"w":3},
                    "audio":{"name":"no path"},"media":null,"bg":{"kind":"image","path":"p","fit":"cover"},
                    "boxes":[{"id":"b","text":"t","frame":{"x":1,"y":2,"w":3,"h":4}}]}]}
        """
        let (out, original) = try roundTrip(Song.self, json)
        #expect(out == original)
    }

    @Test func clearingAFieldStillRemovesIt() throws {
        var song = try JSONDecoder().decode(Song.self, from: Data(#"{"id":"a","title":"T","slides":[{"id":"s","label":"","text":"x","footer":"f","frame":{"x":1,"y":2,"w":3,"h":4}}]}"#.utf8))
        song.slides[0].footer = nil
        song.slides[0].frame = nil
        let out = try JSONDecoder().decode(JSONValue.self, from: JSONEncoder().encode(song))
        guard case .object(let o) = out, case .array(let slides)? = o["slides"], case .object(let s) = slides[0] else { Issue.record("shape"); return }
        #expect(s["footer"] == nil && s["frame"] == nil)
    }

    @Test func aNewTypedValueWinsOverKeptRawData() throws {
        var song = try JSONDecoder().decode(Song.self, from: Data(#"{"id":"a","title":"T","slides":[{"id":"s","label":"","text":"x","footer":{"rich":true}}]}"#.utf8))
        song.slides[0].footer = "plain"
        let out = try JSONDecoder().decode(JSONValue.self, from: JSONEncoder().encode(song))
        guard case .object(let o) = out, case .array(let slides)? = o["slides"], case .object(let s) = slides[0] else { Issue.record("shape"); return }
        #expect(s["footer"] == .string("plain"))
    }
}

final class ManagedFlag: @unchecked Sendable {
    private let lock = NSLock()
    private var value = false
    var isSet: Bool { lock.withLock { value } }
    func set() { lock.withLock { value = true } }
}
