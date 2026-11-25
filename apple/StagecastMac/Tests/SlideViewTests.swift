import AppKit
import StagecastCore
import SwiftUI
import Testing
@testable import StagecastMac

@MainActor @Suite struct SlideViewTests {
    struct Pixels { var w: Int; var h: Int; var data: [UInt8]
        func rgb(_ x: Int, _ y: Int) -> (Int, Int, Int) { let i = (y * w + x) * 4; return (Int(data[i]), Int(data[i + 1]), Int(data[i + 2])) }
        /// Rows (top to bottom) containing at least one pixel that differs from `background`.
        func rowsDiffering(from background: (Int, Int, Int)) -> [Int] {
            (0..<h).filter { y in (0..<w).contains { x in let p = rgb(x, y); return abs(p.0 - background.0) + abs(p.1 - background.1) + abs(p.2 - background.2) > 40 } }
        }
    }

    func render<V: View>(_ view: V, w: Int = 640, h: Int = 360) -> Pixels? {
        let r = ImageRenderer(content: view.frame(width: CGFloat(w), height: CGFloat(h)))
        r.scale = 1
        guard let cg = r.cgImage else { return nil }
        var data = [UInt8](repeating: 0, count: cg.width * cg.height * 4)
        let ctx = CGContext(data: &data, width: cg.width, height: cg.height, bitsPerComponent: 8, bytesPerRow: cg.width * 4,
                            space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
        ctx.draw(cg, in: CGRect(x: 0, y: 0, width: cg.width, height: cg.height))
        return Pixels(w: cg.width, h: cg.height, data: data)
    }

    func frame(_ text: String = "Hello", bg: Background = .color("#112233"), edit: (inout Frame) -> Void = { _ in }) -> Frame {
        var f = Frame.empty
        f.text = text; f.bg = bg
        f.theme.size = 20
        edit(&f)
        return f
    }

    @Test func fontMeasureGrowsWithTextAndSize() {
        let t = Theme.default
        let small = fontMeasure(for: t, px: 20), big = fontMeasure(for: t, px: 40)
        #expect(small("Hello") > 0 && small("Hello World") > small("Hello") && big("Hello") > small("Hello") * 1.9)
        var tracked = t; tracked.tracking = 0.2
        #expect(fontMeasure(for: tracked, px: 20)("Hello") > small("Hello"))
        var bold = t; bold.bold = true
        #expect(fontMeasure(for: bold, px: 20)("Hello") >= small("Hello"))
    }

    @Test func unknownFontFallsBackToTheSystemFont() {
        var t = Theme.default
        t.font = "Not A Real Font, Also Fake"
        #expect(fontMeasure(for: t, px: 20)("Hello") > 0)
    }

    @Test func colourParsingHandlesShortLongAndBadValues() {
        #expect(NSColor(hex: "#ff0000")?.usingColorSpace(.sRGB)?.redComponent == 1)
        #expect(NSColor(hex: "#0f0")?.usingColorSpace(.sRGB)?.greenComponent == 1)
        #expect(NSColor(hex: "red") == nil && NSColor(hex: "#12") == nil && NSColor(hex: "") == nil)
    }

    @Test func slideViewRendersTextOnAColour() throws {
        let p = try #require(render(SlideView(frame: frame())))
        #expect(p.rgb(2, 2) == (0x11, 0x22, 0x33))
        #expect(!p.rowsDiffering(from: (0x11, 0x22, 0x33)).isEmpty)
    }

    @Test func textIsDrawnInTheThemeColour() throws {
        // White on a dark background: some pixels are bright, none are tinted.
        let white = try #require(render(SlideView(frame: frame("Hello World") { $0.theme.color = "#ffffff"; $0.theme.shadow = false }), w: 640, h: 360))
        let brightest = (0..<white.h).flatMap { y in (0..<white.w).map { x in white.rgb(x, y) } }.map { $0.0 + $0.1 + $0.2 }.max() ?? 0
        #expect(brightest > 3 * 200)
        // Red text: red channel high, green and blue low at the strongest red pixel.
        let red = try #require(render(SlideView(frame: frame("Hello World", bg: .color("#000000")) { $0.theme.color = "#ff0000"; $0.theme.shadow = false }), w: 640, h: 360))
        let reddest = (0..<red.h).flatMap { y in (0..<red.w).map { x in red.rgb(x, y) } }.max { $0.0 < $1.0 }!
        #expect(reddest.0 > 200 && reddest.1 < 60 && reddest.2 < 60)
    }

    @Test func outlineAndShadowDoNotChangeTheFillColour() throws {
        let p = try #require(render(SlideView(frame: frame("Hello World", bg: .color("#000000")) { $0.theme.color = "#ffffff"; $0.theme.outline = 0.3; $0.theme.outlineColor = "#0000ff"; $0.theme.shadow = true }), w: 640, h: 360))
        let pixels = (0..<p.h).flatMap { y in (0..<p.w).map { x in p.rgb(x, y) } }
        #expect(pixels.contains { $0.0 > 200 && $0.1 > 200 && $0.2 > 200 })       // white fill
        #expect(pixels.contains { $0.2 > 150 && $0.0 < 60 && $0.1 < 60 })          // blue outline
    }

    @Test func textAtTheTopSitsInTheTopHalf() throws {
        let top = try #require(render(SlideView(frame: frame("Top") { $0.theme.valign = "top" })))
        let rows = top.rowsDiffering(from: (0x11, 0x22, 0x33))
        #expect(!rows.isEmpty && rows.allSatisfy { $0 < top.h / 2 })
        let bottom = try #require(render(SlideView(frame: frame("Bottom") { $0.theme.valign = "bottom" })))
        let low = bottom.rowsDiffering(from: (0x11, 0x22, 0x33))
        #expect(!low.isEmpty && low.allSatisfy { $0 > bottom.h / 2 })
    }

    @Test func blackoutRendersAllBlack() throws {
        let p = try #require(render(SlideView(frame: frame { $0.blackout = true })))
        #expect(p.rowsDiffering(from: (0, 0, 0)).isEmpty)
    }

    @Test func clearTextShowsTheBackgroundOnly() throws {
        let cleared = try #require(render(SlideView(frame: frame { $0.clearText = true })))
        let empty = try #require(render(SlideView(frame: frame("") { _ in })))
        #expect(cleared.data == empty.data && cleared.rowsDiffering(from: (0x11, 0x22, 0x33)).isEmpty)
    }

    @Test func transparentAndMissingImageBackgroundsAreBlack() throws {
        let clear = try #require(render(SlideView(frame: frame("", bg: .transparent) { _ in })))
        #expect(clear.rowsDiffering(from: (0, 0, 0)).isEmpty)
        let missing = try #require(render(SlideView(frame: frame("", bg: .image(path: "/no/such/file.png")) { _ in })))
        #expect(missing.rowsDiffering(from: (0, 0, 0)).isEmpty)
    }

    @Test func anImageBackgroundCoversTheFrame() throws {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("bg-\(UUID().uuidString).png")
        let img = NSImage(size: NSSize(width: 40, height: 20))
        img.lockFocus(); NSColor(red: 1, green: 0, blue: 0, alpha: 1).setFill(); NSRect(x: 0, y: 0, width: 40, height: 20).fill(); img.unlockFocus()
        let rep = NSBitmapImageRep(data: img.tiffRepresentation!)!
        try rep.representation(using: .png, properties: [:])!.write(to: url)
        let p = try #require(render(SlideView(frame: frame("", bg: .image(path: url.path)) { _ in })))
        let corner = p.rgb(2, 2), centre = p.rgb(p.w / 2, p.h / 2)
        #expect(corner.0 > 200 && corner.1 < 40 && centre.0 > 200 && centre.1 < 40)
    }

    @Test func stageContentFollowsTheLayout() {
        var f = Frame.empty
        f.songTitle = "Song"; f.label = "Verse 1"; f.text = "Now"; f.nextText = "Later"; f.message = "Hi"
        f.theme.size = 30                      // bigger than every layout maximum, so the layout's own maximum applies
        let both = StageContent(frame: f, layout: .lyricsNext)
        #expect(both.title == "Song · Verse 1" && both.showsCurrent && both.showsNext && !both.showsBigClock && both.maxSize == 12 && both.message == "Hi")
        #expect(!StageContent(frame: f, layout: .lyrics).showsNext && StageContent(frame: f, layout: .lyrics).maxSize == 16)
        let large = StageContent(frame: f, layout: .nextLarge)
        #expect(large.showsNext && large.nextIsLarge && large.maxSize == 6)
        let clock = StageContent(frame: f, layout: .clockTimer)
        #expect(clock.showsBigClock && !clock.showsCurrent && !clock.showsNext)
        f.label = "Song"
        #expect(StageContent(frame: f, layout: .lyricsNext).title == "Song")
        f.blackout = true
        #expect(StageContent(frame: f, layout: .lyricsNext).currentText == "")
        f.blackout = false; f.nextText = ""
        #expect(!StageContent(frame: f, layout: .lyricsNext).showsNext)
        #expect(StageLayout.allCases.map(\.rawValue) == ["lyrics-next", "lyrics", "next-large", "clock-timer"])
    }

    @Test func stageViewRendersNonBlank() throws {
        var f = Frame.empty
        f.songTitle = "Song"; f.text = "Now"; f.nextText = "Later"; f.theme.size = 12
        let p = try #require(render(StageView(frame: f, layout: .lyricsNext, now: Date(timeIntervalSince1970: 0))))
        #expect(!p.rowsDiffering(from: p.rgb(1, 1)).isEmpty && p.rgb(1, 1) == (5, 7, 11))
    }
}
