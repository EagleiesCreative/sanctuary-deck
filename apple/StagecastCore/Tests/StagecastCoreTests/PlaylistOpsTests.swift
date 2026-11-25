import Testing
@testable import StagecastCore

@Suite struct PlaylistOpsTests {
    func make(_ items: [PlaylistItem], show: ShowState = ShowState()) -> ShowPlaylist {
        ShowPlaylist(items: items, show: show, shownServiceID: "svc", serviceIDs: ["svc", "other"])
    }
    /// [h1, a, b, c]
    var base: [PlaylistItem] { [ShowFixture.item("h1", header: "H"), ShowFixture.item("i-a", song: "a"), ShowFixture.item("i-b", song: "b"), ShowFixture.item("i-c", song: "c")] }
    func ids(_ p: ShowPlaylist) -> [String] { p.items.map(\.id) }

    @Test func addAtTheEndSelectsIt() {
        var p = make(base)
        let at = p.add(songID: "z", makeID: { "new" })
        #expect(at == 4 && p.items[4].id == "new" && p.items[4].songId == "z" && p.show.selected == 4)
    }

    @Test func addClampsTheIndex() {
        var p = make(base)
        #expect(p.add(songID: "z", at: -5, makeID: { "n1" }) == 0)
        #expect(p.add(songID: "z", at: 99, makeID: { "n2" }) == 5)
    }

    @Test func addAboveTheLiveItemKeepsTheSameSlideLive() {
        var p = make(base, show: ShowState(item: 2, slide: 1, serviceID: "svc", selected: 2))
        _ = p.add(songID: "z", at: 1, makeID: { "n" })
        #expect(p.show.item == 3 && p.show.slide == 1 && p.items[3].id == "i-b")
    }

    @Test func addBelowTheLiveItemLeavesItAlone() {
        var p = make(base, show: ShowState(item: 1, slide: 0))
        _ = p.add(songID: "z", at: 3, makeID: { "n" })
        #expect(p.show.item == 1)
    }

    @Test func moveSwapsAndRemapsLiveAndSelected() {
        var p = make(base, show: ShowState(item: 1, slide: 0, selected: 2))
        p.move(1, to: 2)
        #expect(ids(p) == ["h1", "i-b", "i-a", "i-c"] && p.show.item == 2 && p.show.selected == 1)
        p.move(2, to: 1)
        #expect(p.show.item == 1 && p.show.selected == 2)
    }

    @Test func moveOutOfRangeDoesNothing() {
        var p = make(base, show: ShowState(item: 1, slide: 0))
        let before = p
        p.move(0, to: -1); p.move(3, to: 4); p.move(9, to: 1)
        #expect(ids(p) == ids(before) && p.show == before.show)
    }

    @Test func removeTheLiveItemClearsLive() {
        var p = make(base, show: ShowState(item: 2, slide: 1, serviceID: "svc", selected: 2))
        p.remove(2)
        #expect(ids(p) == ["h1", "i-a", "i-c"] && p.show.item == -1 && p.show.slide == -1)
    }

    @Test func removeAboveLiveShiftsLiveDown() {
        var p = make(base, show: ShowState(item: 3, slide: 0))
        p.remove(1)
        #expect(p.show.item == 2)
    }

    @Test func removeClampsSelectionAndIgnoresBadIndexes() {
        var p = make(base, show: ShowState(selected: 3))
        p.remove(3)
        #expect(p.show.selected == 2)
        p.remove(50); p.remove(-1)
        #expect(p.items.count == 3)
        var empty = make([ShowFixture.item("only", song: "a")], show: ShowState(selected: 0))
        empty.remove(0)
        #expect(empty.items.isEmpty && empty.show.selected == -1)
    }

    @Test func editsDoNotTouchLiveWhenItIsInAnotherService() {
        var p = make(base, show: ShowState(item: 2, slide: 1, serviceID: "other"))
        _ = p.add(songID: "z", at: 0, makeID: { "n" })
        p.remove(0)
        p.move(1, to: 2)
        #expect(p.show.item == 2 && p.show.slide == 1)
        var gone = make(base, show: ShowState(item: 2, slide: 0, serviceID: "deleted"))   // unknown service counts as shown
        _ = gone.add(songID: "z", at: 0, makeID: { "n" })
        #expect(gone.show.item == 3)
    }

    @Test func sectionColoursCycleAndSectionsRename() {
        var p = make([])
        var n = 0
        let colours = (0..<7).map { _ -> String in
            n += 1
            let id = "s\(n)"
            let at = p.addSection(makeID: { id })
            return p.items[at].header!.color
        }
        #expect(colours == ["#6b6a2f", "#2f6b45", "#2b5ea8", "#7b3f35", "#5d4682", "#555560", "#6b6a2f"])
        #expect(p.items[0].header?.title == "New section")
        p.rename(section: 0, to: "Worship")
        p.rename(section: 99, to: "x")
        #expect(p.items[0].header?.title == "Worship")
        var songOnly = make(base)
        songOnly.rename(section: 1, to: "nope")
        #expect(songOnly.items[1].header == nil)
    }
}
