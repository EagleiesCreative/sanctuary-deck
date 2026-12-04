import AppKit
import CoreText
import StagecastCore
import SwiftUI

/// The picture an Audience output (and the operator preview) shows: background, then the text.
struct SlideView: View {
    let frame: Frame

    var body: some View {
        Canvas { context, size in
            context.fill(Path(CGRect(origin: .zero, size: size)), with: .color(.black))
            if frame.blackout { return }
            drawBackground(&context, size)
            let layout = layoutSlide(frame: frame, w: size.width, h: size.height) { fontMeasure(for: $0, px: $1) }
            let blocks = layout.blocks + (layout.footer.map { [$0] } ?? [])
            if blocks.isEmpty { return }
            context.withCGContext { cg in
                for block in blocks { SlideDrawing.draw(block, in: cg, frameH: size.height) }
            }
        }
        .accessibilityLabel(frame.text)
    }

    private func drawBackground(_ context: inout GraphicsContext, _ size: CGSize) {
        switch frame.bg {
        case .color(let hex):
            if let c = NSColor(hex: hex) { context.fill(Path(CGRect(origin: .zero, size: size)), with: .color(Color(nsColor: c))) }
        case .image(let path):
            // Like the Audience output: black behind the picture, then the picture covering the frame.
            guard let image = SlideDrawing.image(at: path), image.size.width > 0, image.size.height > 0 else { return }
            let r = coverRect(iw: image.size.width, ih: image.size.height, w: size.width, h: size.height)
            context.draw(context.resolve(Image(nsImage: image)), in: CGRect(x: r.x, y: r.y, width: r.w, height: r.h))
        case .video, .transparent, .unknown:
            break   // videos come with the media plan; transparent is black on a window output
        }
    }
}

enum SlideDrawing {
    nonisolated(unsafe) private static let images = NSCache<NSString, NSImage>()

    static func image(at path: String) -> NSImage? {
        if let hit = images.object(forKey: path as NSString) { return hit }
        guard let img = NSImage(contentsOfFile: path) else { return nil }
        images.setObject(img, forKey: path as NSString)
        return img
    }

    /// Draws a placed block with CoreText into a top-left-origin context: outline under the fill, one shadow.
    static func draw(_ block: TextBlock, in cg: CGContext, frameH: Double) {
        let t = block.theme
        let font = Fonts.font(css: t.font, px: block.px, bold: t.bold, italic: t.italic)
        // Without this CoreText paints its own default (black) and ignores the fill colour set below.
        let fromContext = NSAttributedString.Key(kCTForegroundColorFromContextAttributeName as String)
        let attrs: [NSAttributedString.Key: Any] = [.font: font, .kern: t.tracking * block.px, fromContext: true]
        let fill = (NSColor(hex: t.color) ?? .white).cgColor
        let outlineColor = (NSColor(hex: t.outlineColor) ?? .black).cgColor
        let outline = t.outline / 100 * frameH
        for line in block.lines where !line.text.isEmpty {
            let ct = CTLineCreateWithAttributedString(NSAttributedString(string: line.text, attributes: attrs))
            var ascent: CGFloat = 0, descent: CGFloat = 0
            _ = CTLineGetTypographicBounds(ct, &ascent, &descent, nil)
            cg.saveGState()
            cg.setAlpha(block.alpha)
            cg.textMatrix = CGAffineTransform(scaleX: 1, y: -1)          // the canvas runs top to bottom
            cg.textPosition = CGPoint(x: line.x, y: line.y + (ascent - descent) / 2)
            if t.shadow {
                cg.setShadow(offset: CGSize(width: 0, height: -0.004 * frameH), blur: 0.012 * frameH, color: CGColor(gray: 0, alpha: 0.85))
            }
            if outline > 0 {
                cg.setTextDrawingMode(.stroke)
                cg.setStrokeColor(outlineColor)
                cg.setLineWidth(outline)
                cg.setLineJoin(.round)
                CTLineDraw(ct, cg)
                cg.setShadow(offset: .zero, blur: 0, color: nil)            // the stroke casts the shadow once
            }
            cg.setTextDrawingMode(.fill)
            cg.setFillColor(fill)
            CTLineDraw(ct, cg)
            cg.restoreGState()
        }
    }
}
