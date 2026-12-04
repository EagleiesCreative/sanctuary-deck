import Foundation
import Testing
@testable import StagecastCore

@Suite struct MacrosTests {
    var refs: MacroRefs {
        var c1 = newCountdown(id: "c1")
        c1.name = "Service start"
        return MacroRefs(
            countdowns: [c1],
            overlays: [(id: "o1", name: "Logo")],
            musicPlaylists: [(id: "m1", name: "Walk-in")],
            playlist: [PlaylistItem(id: "p1", songId: "s1"), PlaylistItem(id: "h1", header: SectionHeader(title: "Worship", color: "#000"))],
            songs: [Song(id: "s1", title: "Announcements", author: "", slides: [])])
    }

    @Test func saysWhatEveryKindOfActionDoes() {
        let all: [MacroAction] = [
            .music(op: .play, playlistId: "m1"), .music(op: .stop, playlistId: nil), .countdown(id: "c1", op: .start),
            .overlay(id: "o1", on: true), .lowerThird(on: false), .message(text: "Wrap up"), .clear(what: .all),
            .blackout(on: true), .goLive(itemId: "p1"), .stopCue,
        ]
        let lines = all.map { describeAction($0, refs) }
        #expect(lines.contains("Play music “Walk-in”"))
        #expect(lines.contains("Start countdown “Service start”"))
        #expect(lines.contains("Go live: “Announcements”"))
        #expect(lines.contains("Fade out the music") && lines.contains("Hide the lower third") && lines.contains("Stage message “Wrap up”"))
        #expect(lines.contains("Clear everything") && lines.contains("Blackout on") && lines.contains("Stop slide audio") && lines.contains("Show overlay “Logo”"))
        for l in lines { #expect(l.count > 5) }
    }

    @Test func namesDeletedThings() {
        #expect(describeAction(.countdown(id: "x", op: .reset), refs) == "Reset countdown “(deleted)”")
        #expect(describeAction(.goLive(itemId: "x"), refs) == "Go live: “(deleted)”")
        #expect(describeAction(.goLive(itemId: "h1"), refs) == "Go live: “Worship”")
        #expect(describeAction(.message(text: ""), refs) == "Clear the stage message")
    }

    @Test func dropsActionsWhoseCountdownOverlayOrItemWasDeleted() {
        let macros = [Macro(id: "x", name: "Pre-service", color: "#2b5ea8", actions: [
            .countdown(id: "gone", op: .start), .overlay(id: "o1", on: true), .goLive(itemId: "gone"), .blackout(on: false),
            .goLive(itemId: "h1"), .music(op: .play, playlistId: "gone"), .music(op: .stop, playlistId: nil),
        ])]
        let kept = cleanMacros(macros, refs)[0].actions
        #expect(kept == [.overlay(id: "o1", on: true), .blackout(on: false), .music(op: .stop, playlistId: nil)])
    }

    @Test func decodesTheWindowsShape() throws {
        let json = ##"{"id":"m","name":"Go","color":"#fff","actions":[{"do":"music","op":"play","playlistId":"m1"},{"do":"stopCue"},{"do":"clear","what":"props"}]}"##
        let m = try JSONDecoder().decode(Macro.self, from: Data(json.utf8))
        #expect(m.actions == [.music(op: .play, playlistId: "m1"), .stopCue, .clear(what: .props)])
        #expect(try JSONDecoder().decode(JSONValue.self, from: JSONEncoder().encode(m)) == JSONValue.parse(json))
    }

    @Test func unknownActionRoundTrips() throws {
        let json = ##"{"id":"m","name":"Go","color":"#fff","actions":[{"do":"teleport","where":"moon"},{"do":"blackout","on":true,"fade":2}]}"##
        let m = try JSONDecoder().decode(Macro.self, from: Data(json.utf8))
        guard case .unknown = m.actions[0], case .unknown = m.actions[1] else { Issue.record("expected unknown actions"); return }
        #expect(try JSONDecoder().decode(JSONValue.self, from: JSONEncoder().encode(m)) == JSONValue.parse(json))
        #expect(cleanMacros([m], refs)[0].actions.count == 2)
        #expect(describeAction(m.actions[0], refs) == "Unknown action")
    }
}
