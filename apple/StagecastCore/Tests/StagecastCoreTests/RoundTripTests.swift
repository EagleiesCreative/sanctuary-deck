import Foundation
import Testing
@testable import StagecastCore

@Suite struct RoundTripTests {
    func encoded<T: Encodable>(_ v: T) throws -> String {
        try JSONDecoder().decode(JSONValue.self, from: JSONEncoder().encode(v)).pretty()
    }

    /// What the Windows app wrote, read and written back by the Swift models, comes out byte-identical.
    @Test func unchangedItemsRewriteByteIdentical() throws {
        for (rel, type) in [("songs/song-amazing.json", Song.self), ("songs/song-plain.json", Song.self)] {
            let original = try Fixtures.read(rel)
            let model = try JSONDecoder().decode(type, from: Data(original.utf8))
            #expect(try encoded(model) == original, "\(rel)")
        }
        let service = try Fixtures.read("services/svc-1.json")
        #expect(try encoded(JSONDecoder().decode(Service.self, from: Data(service.utf8))) == service)
        let look = try Fixtures.read("look.json")
        #expect(try encoded(JSONDecoder().decode(LibraryLook.self, from: Data(look.utf8))) == look)
    }

    @Test func openEditSaveKeepsFolderCompatible() throws {
        let root = try Fixtures.windowsFolderCopy()
        let folder = LibraryFolder(root: root)
        let snap = try folder.open()
        let item = try #require(snap.items.first { $0.id == "song-amazing" })

        var song = try JSONDecoder().decode(Song.self, from: Data(item.json.utf8))
        song.slides[1].text = "I once was lost, and now I'm found"
        let result = try folder.write(kind: .song, id: song.id, json: try encoded(song), base: item.hash, machine: "mac")
        guard case .written = result else { Issue.record("expected a clean write, got \(result)"); return }

        let after = try folder.open()
        #expect(after.conflicts.isEmpty && after.items.count == snap.items.count)
        let edited = try #require(after.items.first { $0.id == "song-amazing" })
        let back = try JSONDecoder().decode(Song.self, from: Data(edited.json.utf8))
        #expect(back.slides[1].text == "I once was lost, and now I'm found")
        #expect(back.extra["futureThing"] != nil)                       // a field this version doesn't know survived
        #expect(back.slides[0] == song.slides[0])
        for rel in ["songs/song-plain.json", "services/svc-1.json", "look.json", "stagecast-library.json"] {
            #expect(try String(contentsOf: root.appendingPathComponent(rel), encoding: .utf8) == Fixtures.read(rel), "\(rel) untouched")
        }
    }

    @Test func aSecondEditorWithAStaleBaseGetsAConflictCopyNotALostEdit() throws {
        let root = try Fixtures.windowsFolderCopy()
        let mac = LibraryFolder(root: root), ipad = LibraryFolder(root: root)
        let item = try #require(try mac.open().items.first { $0.id == "song-plain" })
        _ = try ipad.open()
        func edit(_ text: String) throws -> String {
            var s = try JSONDecoder().decode(Song.self, from: Data(item.json.utf8)); s.slides[0].text = text; return try encoded(s)
        }
        guard case .written = try mac.write(kind: .song, id: "song-plain", json: try edit("from the Mac"), base: item.hash, machine: "mac") else { Issue.record("mac write"); return }
        guard case .conflict(let theirs, _, let copy) = try ipad.write(kind: .song, id: "song-plain", json: try edit("from the iPad"), base: item.hash, machine: "ipad") else { Issue.record("expected conflict"); return }
        #expect(theirs?.contains("from the Mac") == true && copy.hasPrefix("song-plain.conflict-ipad-"))
        #expect(mac.conflicts().count == 1)
    }
}
