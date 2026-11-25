import Testing
@testable import StagecastCore

/// Helpers shared by the show tests: songs with numbered slides and playlists made of ids.
enum ShowFixture {
    static func song(_ id: String, slides n: Int, kind: String? = nil) -> Song {
        var s = Song(id: id, title: id.uppercased(), author: "", slides: (0..<n).map { Slide(id: "\(id)-\($0)", label: "L\($0)", text: "\(id) text \($0)") })
        s.kind = kind
        return s
    }
    static func item(_ id: String, song: String? = nil, header: String? = nil) -> PlaylistItem {
        PlaylistItem(id: id, songId: song, header: header.map { SectionHeader(title: $0, color: "#000") })
    }
    /// Playlist: [Worship header, a (2 slides), b (3 slides), Talk header, c (1 slide)]
    static func context(shown: String = "svc") -> ShowContext {
        let items = [item("h1", header: "Worship"), item("i-a", song: "a"), item("i-b", song: "b"), item("h2", header: "Talk"), item("i-c", song: "c")]
        let other = Service(id: "other", name: "Other", date: nil, items: [item("o1", song: "c")], updatedAt: 0)
        return ShowContext(playlist: items, services: [Service(id: "svc", name: "S", date: nil, items: items, updatedAt: 0), other],
                           songs: [song("a", slides: 2), song("b", slides: 3), song("c", slides: 1), song("empty", slides: 0)], shownServiceID: shown)
    }
}

@Suite struct ShowTests {
    let ctx = ShowFixture.context()

    @Test func lookupHelpersSkipHeaders() {
        #expect(ctx.firstSong == 1)
        #expect(ctx.stepItem(from: 1, dir: 1) == 2 && ctx.stepItem(from: 2, dir: 1) == 4 && ctx.stepItem(from: 4, dir: 1) == -1)
        #expect(ctx.stepItem(from: 4, dir: -1) == 2 && ctx.stepItem(from: 1, dir: -1) == -1)
        #expect(ctx.itemSong(0) == nil && ctx.itemSong(99) == nil && ctx.itemSong(-1) == nil && ctx.itemSong(1)?.id == "a")
    }

    @Test func goLiveSetsItemSlideAndSelectionAndClearsBlackout() {
        var show = ShowState(blackout: true, clearText: true, held: ShowFixture.song("x", slides: 1))
        show.goLive(item: 2, slide: 1, in: ctx)
        #expect(show.item == 2 && show.slide == 1 && show.selected == 2 && show.serviceID == "svc")
        #expect(!show.blackout && !show.clearText && show.held == nil)
    }

    @Test func goLiveIgnoresAMissingSongOrSlide() {
        var show = ShowState()
        show.goLive(item: 0, slide: 0, in: ctx)      // a section header
        show.goLive(item: 1, slide: 5, in: ctx)      // past the last slide
        show.goLive(item: 99, slide: 0, in: ctx)
        #expect(show == ShowState())
    }

    @Test func nextStepsThroughSlidesThenOnToTheNextSongSkippingHeaders() {
        var show = ShowState()
        show.next(in: ctx)                            // nothing live: starts at the first song
        #expect((show.item, show.slide) == (1, 0))
        show.next(in: ctx); #expect((show.item, show.slide) == (1, 1))
        show.next(in: ctx); #expect((show.item, show.slide) == (2, 0))
        for _ in 0..<2 { show.next(in: ctx) }
        #expect((show.item, show.slide) == (2, 2))
        show.next(in: ctx); #expect((show.item, show.slide) == (4, 0))   // skipped the "Talk" header
    }

    @Test func nextAtTheEndOfTheServiceStaysOnTheLastSlide() {
        var show = ShowState()
        show.goLive(item: 4, slide: 0, in: ctx)
        show.next(in: ctx)
        #expect((show.item, show.slide) == (4, 0))
    }

    @Test func nextWithNothingLiveStartsAtTheSelectedSongElseTheFirst() {
        var show = ShowState(selected: 2)
        show.next(in: ctx); #expect(show.item == 2)
        var header = ShowState(selected: 0)
        header.next(in: ctx); #expect(header.item == 1)
    }

    @Test func prevStepsBackAndAcrossSongsToTheLastSlide() {
        var show = ShowState()
        show.goLive(item: 4, slide: 0, in: ctx)
        show.prev(in: ctx); #expect((show.item, show.slide) == (2, 2))
        show.prev(in: ctx); #expect((show.item, show.slide) == (2, 1))
        show.goLive(item: 1, slide: 0, in: ctx)
        show.prev(in: ctx); #expect((show.item, show.slide) == (1, 0))   // nothing before the first song
    }

    @Test func prevWithNothingLiveDoesNothing() {
        var show = ShowState()
        show.prev(in: ctx)
        #expect(show == ShowState())
    }

    @Test func manualMovesDropAHeldSongAndTheFlags() {
        var show = ShowState()
        show.goLive(item: 1, slide: 0, in: ctx)
        show.held = ShowFixture.song("old", slides: 1)
        show.blackout = true; show.clearText = true
        show.next(in: ctx)
        #expect(show.held == nil && !show.blackout && !show.clearText && show.slide == 1)
    }

    @Test func nextWhenLiveItemIsInAnotherServiceFinishesItsSlidesThenGoesToTheShownService() {
        var show = ShowState(item: 0, slide: 0, serviceID: "other")
        show.next(in: ctx)                            // the other service's only item has one slide
        #expect(show.serviceID == "svc" && show.item == 1 && show.slide == 0)
        var two = ShowState(item: 1, slide: 0, serviceID: "other")
        two.next(in: ctx)                             // "other" item 1 does not exist: playlist of other has 1 item
        #expect(two.serviceID == "svc" && two.item == 1)
    }

    @Test func prevInAnotherServiceOnlyStepsItsOwnSlides() {
        var items = ShowFixture.context()
        items.services[1].items = [ShowFixture.item("o1", song: "b")]
        var show = ShowState(item: 0, slide: 2, serviceID: "other")
        show.prev(in: items); #expect(show.slide == 1 && show.serviceID == "other")
        show.slide = 0
        show.prev(in: items); #expect(show.slide == 0)
    }

    @Test func clearSlideClearsLiveAndTextFlagButLeavesBlackout() {
        var show = ShowState(item: 1, slide: 1, blackout: true, clearText: true, selected: 1)
        show.clearSlide()
        #expect(show.item == -1 && show.slide == -1 && !show.clearText && show.blackout && show.selected == 1)
        show.clearAll()
        #expect(!show.blackout)
    }

    @Test func toggleBlackoutAndClearTextFlip() {
        var show = ShowState()
        show.toggleBlackout(); show.toggleClear()
        #expect(show.blackout && show.clearText)
        show.toggleBlackout(); show.toggleClear()
        #expect(!show.blackout && !show.clearText)
    }

    @Test func emptyPlaylistAndEmptySongsDoNothing() {
        let none = ShowContext(playlist: [], services: [], songs: [], shownServiceID: "")
        var show = ShowState()
        show.next(in: none); show.prev(in: none); show.goLive(item: 0, slide: 0, in: none)
        #expect(show == ShowState())
        var onlyHeaders = ShowFixture.context()
        onlyHeaders.playlist = [ShowFixture.item("h", header: "H")]
        show.next(in: onlyHeaders)
        #expect(show == ShowState())
        var emptySong = ShowFixture.context()
        emptySong.playlist = [ShowFixture.item("e", song: "empty")]
        show.next(in: emptySong)
        #expect(show == ShowState())
    }

    @Test func liveSongPrefersAHeldSongAndFallsBackToTheShownPlaylistWhenTheServiceIsGone() {
        var show = ShowState(item: 1, slide: 0, serviceID: "deleted-service")
        #expect(ctx.liveOnShown(show) && ctx.liveSong(show)?.id == "a")
        show.held = ShowFixture.song("held", slides: 1)
        #expect(ctx.liveSong(show)?.id == "held")
        #expect(!ctx.liveOnShown(ShowState(item: 0, slide: 0, serviceID: "other")))
        #expect(ctx.liveOnShown(ShowState()))
    }
}
