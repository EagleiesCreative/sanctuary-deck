import Foundation
import Testing
@testable import StagecastCore

@Suite struct ModelsTests {
    func decodeSong(_ json: String) throws -> Song {
        try JSONDecoder().decode(Song.self, from: Data(json.utf8))
    }
    func encode<T: Encodable>(_ v: T) throws -> JSONValue {
        try JSONDecoder().decode(JSONValue.self, from: JSONEncoder().encode(v))
    }

    @Test func decodesWindowsSong() throws {
        let song = try decodeSong(Fixtures.read("songs/song-amazing.json"))
        #expect(song.title == "Amazing Grace")
        #expect(song.slides.count == 2)
        #expect(song.slides[0].frame == BoxFrame(x: 6, y: 6, w: 88, h: 88))
        #expect(song.slides[0].boxes?.first?.frame.w == 30)
        #expect(song.slides[0].audio?.volume == 0.8)
        #expect(song.slides[1].footer == "John Newton")
        #expect(song.bg == .image(path: "C:\\Media\\sky.jpg"))
        #expect(song.advance?.seconds == 5)
    }

    @Test func keepsUnknownFieldsAtEveryLevel() throws {
        let json = """
        {"id":"a","title":"T","author":"","futureThing":{"a":[1,2.5]},
         "slides":[{"id":"s","label":"","text":"x","slideExtra":true,
           "boxes":[{"id":"b","text":"t","frame":{"x":1,"y":2,"w":3,"h":4},"boxExtra":"yes","style":{"size":5,"themeExtra":7}}]}]}
        """
        let song = try decodeSong(json)
        let out = try encode(song)
        let original = try JSONValue.parse(json)
        #expect(out == original)
    }

    @Test func unknownBackgroundKindRoundTrips() throws {
        let raw = #"{"kind":"gradient","stops":[1]}"#
        let bg = try JSONDecoder().decode(Background.self, from: Data(raw.utf8))
        guard case .unknown = bg else { Issue.record("expected .unknown"); return }
        #expect(try encode(bg) == JSONValue.parse(raw))
    }

    @Test func prettyMatchesSerdeStyle() throws {
        let v = try JSONValue.parse(#"{"b":[],"a":{"n":14,"f":1.18}}"#)
        #expect(v.pretty() == "{\n  \"a\": {\n    \"f\": 1.18,\n    \"n\": 14\n  },\n  \"b\": []\n}")
    }

    @Test func defaultThemeMatchesTypes() {
        let t = Theme.default
        #expect(t.font == "Segoe UI, Arial, sans-serif")
        #expect(t.size == 14 && t.color == "#ffffff" && t.shadow)
        #expect(t.align == "center" && t.valign == "middle")
        #expect(!t.bold && !t.italic && !t.upper)
        #expect(t.lineHeight == 1.18 && t.tracking == 0 && t.outline == 0 && t.outlineColor == "#000000")
        #expect(TextPreset.defaults.map(\.id) == ["lyrics", "lyrics-lower", "title", "scripture", "captions", "announcement"])
        #expect(TextPreset.defaults[1].style.valign == "bottom" && TextPreset.defaults[1].style.size == 8)
    }

    @Test func decodesServiceAndLook() throws {
        let svc = try JSONDecoder().decode(Service.self, from: Data(Fixtures.read("services/svc-1.json").utf8))
        #expect(svc.items.count == 2 && svc.items[0].header?.title == "Worship" && svc.items[1].macroId == "m1")
        let look = try JSONDecoder().decode(LibraryLook.self, from: Data(Fixtures.read("look.json").utf8))
        #expect(look.presets.count == 6)
    }
}
