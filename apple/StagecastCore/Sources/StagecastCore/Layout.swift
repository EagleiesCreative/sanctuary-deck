import Foundation

// Slide layout rules shared by the preview and the outputs (src/shared/canvas-render.ts), and the
// theme layering used by the operator (`themeFor` in src/operator/state.ts).
// Sizes are % of the frame height, boxes are % of the frame, and text shrinks to fit.

public enum OverlayPosition: String, Codable, Sendable { case tl, tr, bl, br, center, full }

public struct Rect: Sendable, Equatable {
    public var x: Double, y: Double, w: Double, h: Double
    public init(x: Double, y: Double, w: Double, h: Double) { self.x = x; self.y = y; self.w = w; self.h = h }
}

/// Width of a string in pixels, for the font currently set.
public typealias Measure = @Sendable (String) -> Double

private let margin = 6.0          // .sc-text inset, %
private let footerBottom = 15.0   // .sc-text.has-footer bottom, %
private let minSize = 2.0
private let sizeStep = 0.5
private let overlayMargin = 0.03

/// Lines as the browser lays them out with `white-space: pre-wrap; overflow-wrap: anywhere`: every
/// `\n` starts a line, words wrap at the width, and a word wider than the line breaks by letters.
public func wrapLines(_ text: String, maxWidth: Double, measure: Measure) -> [String] {
    var out: [String] = []
    for para in text.components(separatedBy: "\n") {
        var line = ""
        for word in para.components(separatedBy: " ") {
            let candidate = line.isEmpty ? word : "\(line) \(word)"
            if measure(candidate) <= maxWidth { line = candidate; continue }
            if !line.isEmpty { out.append(line) }
            // The word alone doesn't fit: break it by characters.
            var rest = Array(word)
            while measure(String(rest)) > maxWidth && rest.count > 1 {
                var n = 1
                while n < rest.count && measure(String(rest[0...n])) <= maxWidth { n += 1 }
                out.append(String(rest[0..<n]))
                rest = Array(rest[n...])
            }
            line = String(rest)
        }
        out.append(line)
    }
    return out
}

/// Starts at `maxSize` (% of frame height) and steps down until the wrapped lines fit the box height,
/// never below 2. `measureAt(px)` gives a measurer for that font size.
public func fitSize(_ text: String, maxSize: Double, box: (w: Double, h: Double), frameH: Double, lineHeight: Double,
                    measureAt: (Double) -> Measure) -> (size: Double, lines: [String]) {
    var size = maxSize
    while true {
        let px = (size / 100) * frameH
        let lines = wrapLines(text, maxWidth: box.w, measure: measureAt(px))
        if Double(lines.count) * px * lineHeight <= box.h || size <= minSize { return (size, lines) }
        size = max(minSize, size - sizeStep)
    }
}

/// The main text box in pixels: the slide's own frame, or the standard margins (smaller with a footer).
public func boxRect(_ frame: BoxFrame?, hasFooter: Bool, w: Double, h: Double) -> Rect {
    if let frame { return Rect(x: (frame.x / 100) * w, y: (frame.y / 100) * h, w: (frame.w / 100) * w, h: (frame.h / 100) * h) }
    let x = (margin / 100) * w
    let y = (margin / 100) * h
    let bottom = ((hasFooter ? footerBottom : margin) / 100) * h
    return Rect(x: x, y: y, w: w - 2 * x, h: h - y - bottom)
}

/// Where an image of `iw`×`ih` goes to cover a `w`×`h` frame, centred and cropped (CSS `object-fit: cover`).
public func coverRect(iw: Double, ih: Double, w: Double, h: Double) -> Rect {
    let scale = max(w / iw, h / ih)
    let dw = iw * scale, dh = ih * scale
    return Rect(x: (w - dw) / 2, y: (h - dh) / 2, w: dw, h: dh)
}

/// Where an overlay picture goes: `size` % of the frame width, 3% in from the edges for a corner,
/// centred, or fitted inside the whole frame for "full".
public func overlayRect(_ position: OverlayPosition, size: Double, iw: Double, ih: Double, w: Double, h: Double) -> Rect {
    if position == .full {
        let scale = min(w / iw, h / ih)
        return Rect(x: (w - iw * scale) / 2, y: (h - ih * scale) / 2, w: iw * scale, h: ih * scale)
    }
    let ow = (size / 100) * w
    let oh = ow * (ih / iw)
    let mx = overlayMargin * w, my = overlayMargin * h
    let x = position == .center ? (w - ow) / 2 : (position == .tl || position == .bl ? mx : w - mx - ow)
    let y = position == .center ? (h - oh) / 2 : (position == .tl || position == .tr ? my : h - my - oh)
    return Rect(x: x, y: y, w: ow, h: oh)
}

extension Theme {
    /// This theme with the fields of a partial style laid over it. Fields of the wrong type are ignored.
    public func applying(_ style: [String: JSONValue]) -> Theme {
        var t = self
        for (key, value) in style {
            switch (key, value) {
            case ("font", .string(let v)): t.font = v
            case ("size", .number(let v)): t.size = v
            case ("color", .string(let v)): t.color = v
            case ("shadow", .bool(let v)): t.shadow = v
            case ("align", .string(let v)): t.align = v
            case ("valign", .string(let v)): t.valign = v
            case ("bold", .bool(let v)): t.bold = v
            case ("italic", .bool(let v)): t.italic = v
            case ("upper", .bool(let v)): t.upper = v
            case ("lineHeight", .number(let v)): t.lineHeight = v
            case ("tracking", .number(let v)): t.tracking = v
            case ("outline", .number(let v)): t.outline = v
            case ("outlineColor", .string(let v)): t.outlineColor = v
            default: break
            }
        }
        return t
    }
}

/// Global theme → presentation preset → presentation overrides → slide preset → slide overrides.
/// A preset holds a whole theme, so it replaces everything below it; overrides change only their fields.
public func themeFor(_ global: Theme, presets: [TextPreset], song: Song?, slide: Slide?) -> Theme {
    func preset(_ id: String?) -> Theme? { id.flatMap { id in presets.first { $0.id == id }?.style } }
    var t = global
    if let p = preset(song?.presetId) { t = p }
    if let s = song?.style { t = t.applying(s) }
    if let p = preset(slide?.presetId) { t = p }
    if let s = slide?.style { t = t.applying(s) }
    return t
}

// MARK: - where the lines of a slide go (the geometry of drawBlock / drawLines in canvas-render.ts)

/// One line of text: `x` is where it starts, `y` the middle of its line box, in pixels.
public struct PlacedLine: Sendable, Equatable {
    public var text: String
    public var x: Double
    public var y: Double
}

/// A block of lines in one style, already shrunk to fit and positioned. `px` is the font size in pixels.
public struct TextBlock: Sendable, Equatable {
    public var px: Double
    public var theme: Theme
    public var lines: [PlacedLine]
    public var alpha: Double = 1
}

public struct SlideLayout: Sendable, Equatable {
    public var blocks: [TextBlock]
    public var footer: TextBlock?
}

private let footerSize = 3.6      // .sc-footer font-size, % of height
private let footerOffset = 5.0    // .sc-footer bottom, %
private let footerTracking = 0.04
private let footerAlpha = 0.8

/// Places lines in a box by the theme's alignment; `top` is where the first line box starts.
private func place(_ lines: [String], theme: Theme, rect: Rect, top: Double, px: Double, measure: Measure) -> [PlacedLine] {
    let lh = px * theme.lineHeight
    return lines.enumerated().map { i, line in
        let width = measure(line)
        let x = theme.align == "left" ? rect.x : theme.align == "right" ? rect.x + rect.w - width : rect.x + (rect.w - width) / 2
        return PlacedLine(text: line, x: x, y: top + (Double(i) + 0.5) * lh)
    }
}

/// One text block, shrunk to fit its box and placed by the theme's vertical alignment.
/// `measureAt(theme, px)` measures strings in that font at that pixel size.
public func layoutBlock(_ text: String, theme: Theme, rect: Rect, frameH: Double, measureAt: (Theme, Double) -> Measure) -> TextBlock {
    let shown = theme.upper ? text.uppercased() : text
    let fit = fitSize(shown, maxSize: theme.size, box: (w: rect.w, h: rect.h), frameH: frameH, lineHeight: theme.lineHeight) { measureAt(theme, $0) }
    let px = (fit.size / 100) * frameH
    let height = Double(fit.lines.count) * px * theme.lineHeight
    let top = theme.valign == "top" ? rect.y : theme.valign == "bottom" ? rect.y + rect.h - height : rect.y + (rect.h - height) / 2
    return TextBlock(px: px, theme: theme, lines: place(fit.lines, theme: theme, rect: rect, top: top, px: px, measure: measureAt(theme, px)))
}

/// The small centred line at the bottom of a slide (a scripture reference).
public func layoutFooter(_ footer: String, theme: Theme, w: Double, h: Double, measureAt: (Theme, Double) -> Measure) -> TextBlock {
    var t = theme
    t.align = "center"
    t.tracking += footerTracking
    let px = (footerSize / 100) * h
    let shown = theme.upper ? footer.uppercased() : footer
    let rect = Rect(x: (6 / 100) * w, y: 0, w: w * (1 - (2 * 6) / 100), h: h)
    let measure = measureAt(t, px)
    let lines = wrapLines(shown, maxWidth: rect.w, measure: measure)
    let height = Double(lines.count) * px * t.lineHeight
    let top = h - (footerOffset / 100) * h - height
    return TextBlock(px: px, theme: t, lines: place(lines, theme: t, rect: rect, top: top, px: px, measure: measure), alpha: footerAlpha)
}

/// Every text block of a frame (the main text, extra boxes, the footer). Nothing during a blackout or
/// while the text is cleared.
public func layoutSlide(frame: Frame, w: Double, h: Double, measureAt: (Theme, Double) -> Measure) -> SlideLayout {
    if frame.blackout || frame.clearText { return SlideLayout(blocks: [], footer: nil) }
    var blocks: [TextBlock] = []
    if !frame.text.isEmpty {
        let rect = boxRect(frame.textFrame, hasFooter: !frame.footer.isEmpty && frame.textFrame == nil, w: w, h: h)
        blocks.append(layoutBlock(frame.text, theme: frame.theme, rect: rect, frameH: h, measureAt: measureAt))
    }
    for box in frame.boxes where !box.text.isEmpty {
        blocks.append(layoutBlock(box.text, theme: box.theme, rect: boxRect(box.frame, hasFooter: false, w: w, h: h), frameH: h, measureAt: measureAt))
    }
    let footer = frame.footer.isEmpty ? nil : layoutFooter(frame.footer, theme: frame.theme, w: w, h: h, measureAt: measureAt)
    return SlideLayout(blocks: blocks, footer: footer)
}
