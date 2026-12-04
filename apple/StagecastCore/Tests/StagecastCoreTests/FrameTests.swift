import Foundation
import Testing
@testable import StagecastCore

@Suite struct FrameTests {
    let look = LibraryLook(theme: .default, presets: TextPreset.defaults)

    func frame(_ show: ShowState, _ ctx: ShowContext = ShowFixture.context(), look: LibraryLook? = nil, message: String = "") -> Frame {
        buildFrame(show: show, ctx: ctx, look: look ?? self.look, message: message, transition: .fade, transitionMs: 500)
    }
    func live(_ item: Int, _ slide: Int, _ ctx: ShowContext = ShowFixture.context()) -> ShowState {
        var s = ShowState(); s.goLive(item: item, slide: slide, in: ctx); return s
    }

    @Test func emptyWhenNothingIsLive() {
        var expected = Frame.empty
        expected.message = "hello"
        #expect(frame(ShowState(), message: "hello") == expected)
        #expect(Frame.empty.bg == .transparent && Frame.empty.theme == .default && Frame.empty.transitionMs == 500 && Frame.empty.transition == .fade)
    }

    @Test func textLabelFooterAndTitleComeFromTheLiveSlide() {
        var ctx = ShowFixture.context()
        ctx.songs[0].slides[1].footer = "Foot"
        let f = frame(live(1, 1, ctx), ctx)
        #expect(f.songTitle == "A" && f.label == "L1" && f.text == "a text 1" && f.footer == "Foot")
    }

    @Test func nextTextIsTheFollowingSlide() { #expect(frame(live(2, 0)).nextText == "b text 1") }

    @Test func nextTextAfterTheLastSlideIsTheNextSongsFirstSlideSkippingHeaders() {
        #expect(frame(live(2, 2)).nextText == "c text 0")     // header "Talk" skipped
    }

    @Test func nextTextAfterTheLastSongIsEmpty() { #expect(frame(live(4, 0)).nextText == "") }

    @Test func nextTextWhileLiveInAnotherServiceIsTheShownServicesFirstSong() {
        let ctx = ShowFixture.context()
        let show = ShowState(item: 0, slide: 0, serviceID: "other")      // other service: one slide of "c"
        #expect(frame(show, ctx).nextText == "a text 0")
    }

    @Test func backgroundFallsBackSlideThenSongThenTransparent() {
        var ctx = ShowFixture.context()
        #expect(frame(live(1, 0, ctx), ctx).bg == .transparent)
        ctx.songs[0].bg = .color("#111111")
        #expect(frame(live(1, 0, ctx), ctx).bg == .color("#111111"))
        ctx.songs[0].slides[0].bg = .image(path: "/p.png")
        #expect(frame(live(1, 0, ctx), ctx).bg == .image(path: "/p.png"))
    }

    @Test func mediaSongsHaveATransparentOwnBackground() {
        var ctx = ShowFixture.context()
        ctx.songs[0].kind = "media"
        ctx.songs[0].bg = .video(path: "/v.mp4")
        #expect(frame(live(1, 0, ctx), ctx).bg == .transparent)
    }

    @Test func themeUsesPresetsAndOverrides() {
        var ctx = ShowFixture.context()
        ctx.songs[0].presetId = "title"
        #expect(frame(live(1, 0, ctx), ctx).theme.size == 22)
        ctx.songs[0].slides[0].style = ["size": .number(9)]
        let t = frame(live(1, 0, ctx), ctx).theme
        #expect(t.size == 9 && t.bold)                       // the slide override wins; the preset's bold stays
        // With no preset the global theme shows through (a preset replaces it).
        var custom = look; custom.theme.color = "#ff0000"
        let plain = ShowFixture.context()
        #expect(frame(live(1, 0, plain), plain, look: custom).theme.color == "#ff0000")
        #expect(frame(live(1, 0, ctx), ctx, look: custom).theme.color == "#ffffff")
    }

    @Test func boxesGetTheSlideThemeLayeredWithTheirOwnStyle() {
        var ctx = ShowFixture.context()
        ctx.songs[0].slides[0].frame = BoxFrame(x: 10, y: 20, w: 30, h: 40)
        ctx.songs[0].slides[0].style = ["size": .number(9)]
        ctx.songs[0].slides[0].boxes = [TextBox(id: "b", text: "Box", frame: BoxFrame(x: 1, y: 2, w: 3, h: 4), style: ["color": .string("#00ff00")])]
        let f = frame(live(1, 0, ctx), ctx)
        #expect(f.textFrame == BoxFrame(x: 10, y: 20, w: 30, h: 40))
        #expect(f.boxes.count == 1 && f.boxes[0].text == "Box" && f.boxes[0].theme.size == 9 && f.boxes[0].theme.color == "#00ff00")
    }

    @Test func blackoutClearTextAndTransitionAreCopiedThrough() {
        var show = live(1, 0)
        show.blackout = true; show.clearText = true
        let f = buildFrame(show: show, ctx: ShowFixture.context(), look: look, message: "m", transition: .pushLeft, transitionMs: 900)
        #expect(f.blackout && f.clearText && f.message == "m" && f.transition == .pushLeft && f.transitionMs == 900)
    }

    @Test func aHeldSongIsWhatTheFrameShows() {
        var show = live(1, 0)
        show.held = ShowFixture.song("old", slides: 2)
        #expect(frame(show).text == "old text 0" && frame(show).nextText == "old text 1")
    }
}
