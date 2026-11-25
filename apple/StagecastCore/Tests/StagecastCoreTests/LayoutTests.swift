import Foundation
import Testing
@testable import StagecastCore

@Suite struct LayoutTests {
    // A fake font: every character is 10 px wide at size 10 px (width scales with the font size).
    let measure: Measure = { Double($0.count) * 10 }
    let measureAt: (Double) -> Measure = { px in { Double($0.count) * px } }

    @Test func wrapsByWordsAtTheWidth() { #expect(wrapLines("aaa bbb ccc", maxWidth: 70, measure: measure) == ["aaa bbb", "ccc"]) }
    @Test func breaksAWordLongerThanTheLineByCharacters() {
        #expect(wrapLines("abcdefghij", maxWidth: 40, measure: measure) == ["abcd", "efgh", "ij"])
        #expect(wrapLines("hi abcdefgh", maxWidth: 40, measure: measure) == ["hi", "abcd", "efgh"])
    }
    @Test func keepsLineBreaksAndBlankLines() { #expect(wrapLines("a\n\nb", maxWidth: 100, measure: measure) == ["a", "", "b"]) }
    @Test func givesOneEmptyLineForEmptyText() { #expect(wrapLines("", maxWidth: 100, measure: measure) == [""]) }
    @Test func wrapsEmojiAndAccentsWithoutSplittingCharacters() {
        #expect(wrapLines("👍👍👍👍👍", maxWidth: 30, measure: measure) == ["👍👍👍", "👍👍"])
    }

    @Test func fitKeepsTheSizeWhenTheTextFits() {
        let r = fitSize("short", maxSize: 10, box: (w: 1000, h: 1000), frameH: 1000, lineHeight: 1, measureAt: measureAt)
        #expect(r.size == 10 && r.lines == ["short"])
    }
    @Test func fitShrinksInHalfSteps() {
        // At 10% of 1000 px = 100 px per line, 3 lines need 300 px; the box is 250 px high.
        let r = fitSize("a\nb\nc", maxSize: 10, box: (w: 1000, h: 250), frameH: 1000, lineHeight: 1, measureAt: measureAt)
        #expect(r.size == 8 && Double(r.lines.count) * (r.size / 100) * 1000 <= 250)
    }
    @Test func fitNeverGoesBelowTwo() {
        #expect(fitSize("a\nb\nc\nd", maxSize: 10, box: (w: 1000, h: 1), frameH: 1000, lineHeight: 1, measureAt: measureAt).size == 2)
    }

    @Test func boxUsesSixPercentMargins() { #expect(boxRect(nil, hasFooter: false, w: 1000, h: 1000) == Rect(x: 60, y: 60, w: 880, h: 880)) }
    @Test func boxLeavesFifteenPercentForAFooter() { #expect(boxRect(nil, hasFooter: true, w: 1000, h: 1000) == Rect(x: 60, y: 60, w: 880, h: 790)) }
    @Test func boxUsesACustomFrameExactly() {
        #expect(boxRect(BoxFrame(x: 10, y: 20, w: 50, h: 25), hasFooter: true, w: 1920, h: 1080) == Rect(x: 192, y: 216, w: 960, h: 270))
    }

    @Test func coverFillsHeightAndCropsSidesOfAWideImage() {
        #expect(coverRect(iw: 4000, ih: 1000, w: 1920, h: 1080) == Rect(x: -1200, y: 0, w: 4320, h: 1080))
    }
    @Test func coverFillsWidthAndCropsTopAndBottomOfATallImage() {
        let r = coverRect(iw: 1000, ih: 2000, w: 1920, h: 1080)
        #expect(r.w == 1920 && r.h == 3840 && r.y == -1380)
    }

    @Test func overlayCornerLogoIsThreePercentIn() {
        let r = overlayRect(.tr, size: 12, iw: 400, ih: 200, w: 1920, h: 1080)
        #expect(abs(r.w - 230.4) < 1e-9 && abs(r.h - 115.2) < 1e-9 && abs(r.x - (1920 - 57.6 - 230.4)) < 1e-9 && abs(r.y - 32.4) < 1e-9)
    }
    @Test func overlayBottomLeftSitsAgainstTheMargins() {
        #expect(overlayRect(.bl, size: 10, iw: 100, ih: 100, w: 1000, h: 1000) == Rect(x: 30, y: 1000 - 30 - 100, w: 100, h: 100))
    }
    @Test func overlayFullFitsInsideTheFrame() {
        #expect(overlayRect(.full, size: 50, iw: 1000, ih: 1000, w: 1920, h: 1080) == Rect(x: 420, y: 0, w: 1080, h: 1080))
    }
    @Test func overlayCenterIsCentred() {
        #expect(overlayRect(.center, size: 10, iw: 100, ih: 100, w: 1000, h: 1000) == Rect(x: 450, y: 450, w: 100, h: 100))
    }

    // Global theme → presentation preset → presentation overrides → slide preset → slide overrides.
    @Test func themeLayersOverrideInOrder() throws {
        let presets = TextPreset.defaults
        var song = Song(id: "s", title: "T", author: "", slides: [])
        var slide = Slide(id: "x", label: "", text: "")
        #expect(themeFor(.default, presets: presets, song: song, slide: slide) == .default)

        song.presetId = "title"
        #expect(themeFor(.default, presets: presets, song: song, slide: slide).size == 22)
        song.style = ["size": .number(9), "bold": .bool(false), "nonsense": .number(1)]
        let t2 = themeFor(.default, presets: presets, song: song, slide: slide)
        #expect(t2.size == 9 && !t2.bold && t2.upper)          // overrides win; the preset's other fields stay
        slide.presetId = "scripture"
        let t3 = themeFor(.default, presets: presets, song: song, slide: slide)
        #expect(t3.font == "Georgia, serif" && t3.align == "left" && t3.size == 9 && !t3.upper)   // a preset replaces everything below it
        slide.style = ["size": .number(5), "color": .string("#ff0000"), "shadow": .string("wrong type")]
        let t4 = themeFor(.default, presets: presets, song: song, slide: slide)
        #expect(t4.size == 5 && t4.color == "#ff0000" && t4.shadow)
        #expect(themeFor(.default, presets: presets, song: nil, slide: nil) == .default)
    }
    @Test func unknownPresetIdLeavesTheThemeAlone() {
        var song = Song(id: "s", title: "T", author: "", slides: [])
        song.presetId = "gone"
        #expect(themeFor(.default, presets: TextPreset.defaults, song: song, slide: nil) == .default)
    }
}
