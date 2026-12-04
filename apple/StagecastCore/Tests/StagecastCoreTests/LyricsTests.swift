import Foundation
import Testing
@testable import StagecastCore

@Suite struct LyricsTests {
    func ids() -> () -> String {
        var n = 0
        return { n += 1; return "id\(n)" }
    }
    func pairs(_ slides: [Slide]) -> [[String]] { slides.map { [$0.label, $0.text] } }

    @Test func labelsSlidesFromSectionLinesAndContinuesTheSection() {
        let slides = parseLyrics("[Verse 1]\nA\nB\n\nC\n\n[Chorus]\nD", makeID: ids())
        #expect(pairs(slides) == [["Verse 1", "A\nB"], ["Verse 1", "C"], ["Chorus", "D"]])
        #expect(slides.map(\.id) == ["id1", "id2", "id3"])
    }

    @Test func unlabelledStartUsesSlideNumber() {
        #expect(pairs(parseLyrics("A\n\nB", makeID: ids())) == [["Slide 1", "A"], ["Slide 2", "B"]])
    }

    @Test func handlesWindowsLineEndingsAndBlankInput() {
        #expect(parseLyrics("A\r\n\r\nB").count == 2)
        #expect(parseLyrics("  \n\n ").isEmpty)
        #expect(parseLyrics("").isEmpty)
    }

    @Test func aLeadingByteOrderMarkIsWhitespace() {
        #expect(pairs(parseLyrics("\u{FEFF}[Verse 1]\nA", makeID: ids())) == [["Verse 1", "A"]])
    }

    @Test func reflowSplitsToAtMostNLinesAndKeepsTheTagOnTheFirstSlide() {
        #expect(reflowLyrics("[Verse 1]\nA\nB\nC\nD\nE", perSlide: 2) == "[Verse 1]\nA\nB\n\nC\nD\n\nE")
        #expect(reflowLyrics("A\n B \n\n\nC", perSlide: 5) == "A\nB\n\nC")
        #expect(reflowLyrics("[Only tag]", perSlide: 2) == "[Only tag]")
        #expect(reflowLyrics("A\nB", perSlide: 0) == "A\n\nB")
    }

    @Test func titleIsTheFirstLineThatIsNotASectionTag() {
        #expect(titleFromText("[Verse 1]\n\nAmazing grace\nmore") == "Amazing grace")
        #expect(titleFromText("  \n[Chorus]") == "Untitled")
        #expect(titleFromText("", fallback: "New") == "New")
        let long = String(repeating: "x", count: 80)
        #expect(titleFromText(long) == String(repeating: "x", count: 57) + "…")
    }

    @Test func slidesToLyricsRoundTripsThroughParse() {
        let slides = parseLyrics("[Verse 1]\nA\nB\n\n[Chorus]\nC", makeID: ids())
        #expect(slidesToLyrics(slides) == "[Verse 1]\nA\nB\n\n[Chorus]\nC")
        #expect(pairs(parseLyrics(slidesToLyrics(slides), makeID: ids())) == pairs(slides))
    }

    @Test func mediaCueCarriesToFollowingSlides() {
        let pic = SlideMedia(id: nil, kind: "image", path: "/m/a.png", name: "a")
        let vid = SlideMedia(id: nil, kind: "video", path: "/m/b.mp4", name: "b")
        func slide(_ id: String, _ media: SlideMedia? = nil) -> Slide { Slide(id: id, label: "", text: "", media: media) }
        let slides = [slide("0"), slide("1", pic), slide("2"), slide("3", vid), slide("4")]
        #expect(mediaCueAt(slides: slides, index: 0) == nil)
        #expect(mediaCueAt(slides: slides, index: 1)?.cue == pic && mediaCueAt(slides: slides, index: 1)?.from == 1)
        #expect(mediaCueAt(slides: slides, index: 2)?.cue == pic && mediaCueAt(slides: slides, index: 2)?.from == 1)
        #expect(mediaCueAt(slides: slides, index: 3)?.cue == vid && mediaCueAt(slides: slides, index: 3)?.from == 3)
        #expect(mediaCueAt(slides: slides, index: 4)?.cue == vid)
        #expect(mediaCueAt(slides: slides, index: 99)?.from == 3)
        #expect(mediaCueAt(slides: [], index: 0) == nil)
    }
}
