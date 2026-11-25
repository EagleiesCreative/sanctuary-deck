import Foundation
import Testing
@testable import StagecastCore

@Suite struct SlideLayoutTests {
    // A fake font: every character is as wide as the font size is high.
    let measureAt: (Theme, Double) -> Measure = { _, px in { Double($0.count) * px } }

    func theme(_ edit: (inout Theme) -> Void = { _ in }) -> Theme { var t = Theme.default; t.size = 10; edit(&t); return t }
    func block(_ text: String, _ t: Theme, rect: Rect = Rect(x: 60, y: 60, w: 880, h: 880)) -> TextBlock {
        layoutBlock(text, theme: t, rect: rect, frameH: 1000, measureAt: measureAt)
    }
    func near(_ a: Double, _ b: Double) -> Bool { abs(a - b) < 1e-6 }

    @Test func middleCentredLinesAreCentredInTheBox() {
        let b = block("ab\ncd", theme())
        // px = 100; two lines of 118 = 236 high; top = 60 + (880 - 236) / 2 = 382
        #expect(near(b.px, 100) && b.lines.count == 2)
        #expect(near(b.lines[0].y, 441) && near(b.lines[1].y, 559))
        #expect(near(b.lines[0].x, 400))          // width 200 → 60 + (880 - 200) / 2
    }

    @Test func alignLeftAndRightAndVerticalAlign() {
        let left = block("ab", theme { $0.align = "left"; $0.valign = "top" })
        #expect(near(left.lines[0].x, 60) && near(left.lines[0].y, 60 + 59))
        let right = block("ab", theme { $0.align = "right"; $0.valign = "bottom" })
        #expect(near(right.lines[0].x, 60 + 880 - 200) && near(right.lines[0].y, 60 + 880 - 118 + 59))
    }

    @Test func upperCaseIsAppliedToTheLines() {
        #expect(block("abc", theme { $0.upper = true }).lines.map(\.text) == ["ABC"])
    }

    @Test func textShrinksToFitTheBox() {
        let b = block("a\nb\nc", theme { $0.size = 10 }, rect: Rect(x: 0, y: 0, w: 1000, h: 250))
        #expect(b.px < 100 && Double(b.lines.count) * b.px * 1.18 <= 250 + 1e-6)
    }

    @Test func footerSitsAtTheBottomInSmallCentredText() {
        let f = layoutFooter("F", theme: theme(), w: 1000, h: 1000, measureAt: measureAt)
        #expect(near(f.px, 36) && f.alpha == 0.8 && f.theme.align == "center")
        // height 36 * 1.18 = 42.48; top = 1000 - 50 - 42.48; one line centred on top + 21.24
        #expect(near(f.lines[0].y, 1000 - 50 - 42.48 + 21.24))
        #expect(near(f.lines[0].x, 60 + (880 - 36) / 2))
    }

    @Test func blackoutAndClearTextDrawNothing() {
        var frame = Frame.empty
        frame.text = "Hello"; frame.footer = "Foot"; frame.theme = theme()
        #expect(!layoutSlide(frame: frame, w: 1000, h: 1000, measureAt: measureAt).blocks.isEmpty)
        frame.blackout = true
        #expect(layoutSlide(frame: frame, w: 1000, h: 1000, measureAt: measureAt).blocks.isEmpty)
        frame.blackout = false; frame.clearText = true
        let hidden = layoutSlide(frame: frame, w: 1000, h: 1000, measureAt: measureAt)
        #expect(hidden.blocks.isEmpty && hidden.footer == nil)
    }

    @Test func aFooterShortensTheMainBoxButACustomFrameDoesNot() {
        var frame = Frame.empty
        frame.text = "a\nb\nc\nd\ne\nf\ng\nh"; frame.theme = theme { $0.size = 20; $0.valign = "bottom" }
        let plain = layoutSlide(frame: frame, w: 1000, h: 1000, measureAt: measureAt).blocks[0]
        frame.footer = "Foot"
        let withFooter = layoutSlide(frame: frame, w: 1000, h: 1000, measureAt: measureAt)
        #expect(withFooter.blocks[0].lines.last!.y < plain.lines.last!.y && withFooter.footer != nil)
        frame.textFrame = BoxFrame(x: 6, y: 6, w: 88, h: 88)
        let custom = layoutSlide(frame: frame, w: 1000, h: 1000, measureAt: measureAt).blocks[0]
        #expect(near(custom.lines.last!.y, plain.lines.last!.y))
    }

    @Test func extraBoxesGetTheirOwnThemeAndPosition() {
        var frame = Frame.empty
        frame.text = "Main"; frame.theme = theme()
        frame.boxes = [FrameBox(text: "Box", frame: BoxFrame(x: 10, y: 80, w: 30, h: 10), theme: theme { $0.size = 5; $0.align = "left" }), FrameBox(text: "", frame: BoxFrame(x: 0, y: 0, w: 1, h: 1), theme: theme())]
        let slide = layoutSlide(frame: frame, w: 1000, h: 1000, measureAt: measureAt)
        #expect(slide.blocks.count == 2)                                   // the empty box is skipped
        #expect(near(slide.blocks[1].lines[0].x, 100) && slide.blocks[1].lines[0].y > 800 && slide.blocks[1].theme.size == 5)
    }

    @Test func emptyTextHasNoBlock() {
        var frame = Frame.empty
        frame.theme = theme()
        #expect(layoutSlide(frame: frame, w: 1000, h: 1000, measureAt: measureAt).blocks.isEmpty)
    }
}
