import AppKit
import CoreText
import StagecastCore

/// Turns the CSS-style font lists the Windows app writes ("Segoe UI, Arial, sans-serif") into a font
/// installed on this Mac: the first family that exists wins, then the system font.
enum Fonts {
    nonisolated(unsafe) private static let cache = NSCache<NSString, NSFont>()
    nonisolated(unsafe) private static let installed: Set<String> = Set(NSFontManager.shared.availableFontFamilies)

    static func font(css: String, px: Double, bold: Bool, italic: Bool) -> NSFont {
        let key = "\(css)|\(px)|\(bold)|\(italic)" as NSString
        if let hit = cache.object(forKey: key) { return hit }
        let made = make(css: css, px: px, bold: bold, italic: italic)
        cache.setObject(made, forKey: key)
        return made
    }

    private static func make(css: String, px: Double, bold: Bool, italic: Bool) -> NSFont {
        let size = max(1, px)
        let traits: NSFontTraitMask = italic ? .italicFontMask : []
        let weight = bold ? 9 : 5
        for raw in css.split(separator: ",") {
            let name = raw.trimmingCharacters(in: CharacterSet(charactersIn: " \"'"))
            let family: String
            switch name.lowercased() {
            case "sans-serif", "system-ui", "-apple-system", "": family = ""
            case "serif": family = "Times New Roman"
            case "monospace": family = "Menlo"
            default: family = name
            }
            if family.isEmpty { return system(size, bold, italic) }
            if installed.contains(family), let f = NSFontManager.shared.font(withFamily: family, traits: traits, weight: weight, size: size) { return f }
        }
        return system(size, bold, italic)
    }

    private static func system(_ size: Double, _ bold: Bool, _ italic: Bool) -> NSFont {
        let base = NSFont.systemFont(ofSize: size, weight: bold ? .bold : .regular)
        return italic ? NSFontManager.shared.convert(base, toHaveTrait: .italicFontMask) : base
    }
}

/// Measures a string in a theme's font at a pixel size (with its letter spacing), for the layout rules.
func fontMeasure(for theme: Theme, px: Double) -> Measure {
    let font = Fonts.font(css: theme.font, px: px, bold: theme.bold, italic: theme.italic)
    let kern = theme.tracking * px
    nonisolated(unsafe) let f = font
    return { text in
        let line = CTLineCreateWithAttributedString(NSAttributedString(string: text, attributes: [.font: f, .kern: kern]))
        return CTLineGetTypographicBounds(line, nil, nil, nil)
    }
}

extension NSColor {
    /// A CSS hex colour: #rgb, #rrggbb or #rrggbbaa. Nil for anything else.
    convenience init?(hex: String) {
        var s = hex.trimmingCharacters(in: .whitespaces)
        guard s.hasPrefix("#") else { return nil }
        s.removeFirst()
        if s.count == 3 { s = s.map { "\($0)\($0)" }.joined() }
        guard s.count == 6 || s.count == 8, let v = UInt64(s, radix: 16) else { return nil }
        let hasAlpha = s.count == 8
        let r = Double((v >> (hasAlpha ? 24 : 16)) & 0xff) / 255, g = Double((v >> (hasAlpha ? 16 : 8)) & 0xff) / 255
        let b = Double((v >> (hasAlpha ? 8 : 0)) & 0xff) / 255, a = hasAlpha ? Double(v & 0xff) / 255 : 1
        self.init(srgbRed: r, green: g, blue: b, alpha: a)
    }
}
