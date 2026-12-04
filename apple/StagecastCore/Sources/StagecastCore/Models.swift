import Foundation

// Mirrors src/shared/types.ts. Every model keeps the JSON keys it doesn't know in `extra`.

public struct BoxFrame: Codable, Sendable, Equatable {
    public var x: Double, y: Double, w: Double, h: Double
    public var extra: [String: JSONValue] = [:]
    static let known: Set<String> = ["x", "y", "w", "h"]
    public static let standard = BoxFrame(x: 6, y: 6, w: 88, h: 88)
}
extension BoxFrame {
    public init(from decoder: Decoder) throws {
        let c = try Reader(decoder)
        x = try c.need("x"); y = try c.need("y"); w = try c.need("w"); h = try c.need("h")
        extra = try c.extras(Self.known)
    }
    public func encode(to encoder: Encoder) throws {
        var c = Writer(encoder)
        try c.put("x", x); try c.put("y", y); try c.put("w", w); try c.put("h", h)
        try c.putExtras(extra)
    }
}

public struct Theme: Codable, Sendable, Equatable {
    public var font: String
    public var size: Double
    public var color: String
    public var shadow: Bool
    public var align: String
    public var valign: String
    public var bold: Bool
    public var italic: Bool
    public var upper: Bool
    public var lineHeight: Double
    public var tracking: Double
    public var outline: Double
    public var outlineColor: String
    public var extra: [String: JSONValue] = [:]
    static let known: Set<String> = ["font", "size", "color", "shadow", "align", "valign", "bold", "italic", "upper", "lineHeight", "tracking", "outline", "outlineColor"]

    public static let `default` = Theme(
        font: "Segoe UI, Arial, sans-serif", size: 14, color: "#ffffff", shadow: true, align: "center", valign: "middle",
        bold: false, italic: false, upper: false, lineHeight: 1.18, tracking: 0, outline: 0, outlineColor: "#000000")
}
extension Theme {
    /// Missing fields take the defaults, as `{...DEFAULT_THEME, ...theme}` does in the Windows app.
    public init(from decoder: Decoder) throws {
        var c = try Reader(decoder)
        let d = Theme.default
        font = c.opt("font") ?? d.font; size = c.opt("size") ?? d.size; color = c.opt("color") ?? d.color
        shadow = c.opt("shadow") ?? d.shadow; align = c.opt("align") ?? d.align; valign = c.opt("valign") ?? d.valign
        bold = c.opt("bold") ?? d.bold; italic = c.opt("italic") ?? d.italic; upper = c.opt("upper") ?? d.upper
        lineHeight = c.opt("lineHeight") ?? d.lineHeight; tracking = c.opt("tracking") ?? d.tracking
        outline = c.opt("outline") ?? d.outline; outlineColor = c.opt("outlineColor") ?? d.outlineColor
        extra = try c.extras(Self.known)
    }
    public func encode(to encoder: Encoder) throws {
        var c = Writer(encoder)
        try c.put("font", font); try c.put("size", size); try c.put("color", color); try c.put("shadow", shadow)
        try c.put("align", align); try c.put("valign", valign); try c.put("bold", bold); try c.put("italic", italic)
        try c.put("upper", upper); try c.put("lineHeight", lineHeight); try c.put("tracking", tracking)
        try c.put("outline", outline); try c.put("outlineColor", outlineColor)
        try c.putExtras(extra)
    }
}

public struct TextPreset: Codable, Sendable, Equatable {
    public var id: String
    public var name: String
    public var style: Theme
    public var extra: [String: JSONValue] = [:]
    static let known: Set<String> = ["id", "name", "style"]

    private static func preset(_ id: String, _ name: String, _ edit: (inout Theme) -> Void) -> TextPreset {
        var t = Theme.default
        edit(&t)
        return TextPreset(id: id, name: name, style: t)
    }
    /// Starting presets (DEFAULT_PRESETS in types.ts).
    public static let defaults: [TextPreset] = [
        preset("lyrics", "Lyrics") { _ in },
        preset("lyrics-lower", "Lyrics Lower") { $0.size = 8; $0.valign = "bottom"; $0.outline = 0.25 },
        preset("title", "Title") { $0.size = 22; $0.bold = true; $0.upper = true; $0.tracking = 0.04; $0.font = "Helvetica Neue, Helvetica, Arial, sans-serif" },
        preset("scripture", "Scripture") { $0.font = "Georgia, serif"; $0.size = 9; $0.align = "left"; $0.lineHeight = 1.35 },
        preset("captions", "Captions") { $0.size = 6; $0.valign = "bottom"; $0.shadow = false; $0.outline = 0.3 },
        preset("announcement", "Announcement") { $0.font = "Helvetica Neue, Helvetica, Arial, sans-serif"; $0.size = 10; $0.align = "left"; $0.valign = "top"; $0.lineHeight = 1.3 },
    ]
}
extension TextPreset {
    public init(from decoder: Decoder) throws {
        var c = try Reader(decoder)
        id = try c.need("id"); name = c.opt("name") ?? ""; style = c.opt("style") ?? Theme.default
        extra = try c.extras(Self.known)
    }
    public func encode(to encoder: Encoder) throws {
        var c = Writer(encoder)
        try c.put("id", id); try c.put("name", name); try c.put("style", style)
        try c.putExtras(extra)
    }
}

/// `look.json`: the theme and the text presets.
public struct LibraryLook: Codable, Sendable, Equatable {
    public var theme: Theme
    public var presets: [TextPreset]
    public var extra: [String: JSONValue] = [:]
    static let known: Set<String> = ["theme", "presets"]
}
extension LibraryLook {
    public init(from decoder: Decoder) throws {
        let c = try Reader(decoder)
        theme = try c.need("theme")
        presets = ((try? lenientList(c, "presets", as: TextPreset.self)) ?? [])
        extra = try c.extras(Self.known)
    }
    public func encode(to encoder: Encoder) throws {
        var c = Writer(encoder)
        try c.put("theme", theme); try c.put("presets", presets)
        try c.putExtras(extra)
    }
}

/// A slide or presentation background. Anything that isn't exactly one of the known shapes (an unknown
/// kind, or a known kind carrying extra keys) is `.unknown`, so it is written back unchanged.
public enum Background: Codable, Sendable, Equatable {
    case color(String)
    case image(path: String)
    case video(path: String)
    case transparent
    case unknown(JSONValue)

    public init(from decoder: Decoder) throws {
        let raw = try JSONValue(from: decoder)
        if case .object(let o) = raw, case .string(let kind)? = o["kind"] {
            func only(_ keys: Set<String>) -> Bool { Set(o.keys) == keys }
            switch (kind, o["value"], o["path"]) {
            case ("color", .string(let v)?, _) where only(["kind", "value"]): self = .color(v); return
            case ("image", _, .string(let p)?) where only(["kind", "path"]): self = .image(path: p); return
            case ("video", _, .string(let p)?) where only(["kind", "path"]): self = .video(path: p); return
            case ("transparent", _, _) where only(["kind"]): self = .transparent; return
            default: break
            }
        }
        self = .unknown(raw)
    }

    public func encode(to encoder: Encoder) throws {
        switch self {
        case .color(let v): try JSONValue.object(["kind": .string("color"), "value": .string(v)]).encode(to: encoder)
        case .image(let p): try JSONValue.object(["kind": .string("image"), "path": .string(p)]).encode(to: encoder)
        case .video(let p): try JSONValue.object(["kind": .string("video"), "path": .string(p)]).encode(to: encoder)
        case .transparent: try JSONValue.object(["kind": .string("transparent")]).encode(to: encoder)
        case .unknown(let v): try v.encode(to: encoder)
        }
    }
}

public struct SlideMedia: Codable, Sendable, Equatable {
    public var id: String?
    public var kind: String
    public var path: String
    public var name: String
    public var extra: [String: JSONValue] = [:]
    static let known: Set<String> = ["id", "kind", "path", "name"]
}
extension SlideMedia {
    public init(from decoder: Decoder) throws {
        var c = try Reader(decoder)
        id = c.opt("id"); kind = try c.need("kind"); path = try c.need("path"); name = c.opt("name") ?? ""
        extra = try c.extras(Self.known)
    }
    public func encode(to encoder: Encoder) throws {
        var c = Writer(encoder)
        try c.put("id", id); try c.put("kind", kind); try c.put("path", path); try c.put("name", name)
        try c.putExtras(extra)
    }
}

public struct SlideAudio: Codable, Sendable, Equatable {
    public var path: String
    public var name: String
    public var volume: Double?
    public var loop: Bool?
    public var fadeMusic: Bool?
    public var extra: [String: JSONValue] = [:]
    static let known: Set<String> = ["path", "name", "volume", "loop", "fadeMusic"]
}
extension SlideAudio {
    public init(from decoder: Decoder) throws {
        var c = try Reader(decoder)
        path = try c.need("path"); name = c.opt("name") ?? ""
        volume = c.opt("volume"); loop = c.opt("loop"); fadeMusic = c.opt("fadeMusic")
        extra = try c.extras(Self.known)
    }
    public func encode(to encoder: Encoder) throws {
        var c = Writer(encoder)
        try c.put("path", path); try c.put("name", name); try c.put("volume", volume)
        try c.put("loop", loop); try c.put("fadeMusic", fadeMusic)
        try c.putExtras(extra)
    }
}

public struct TextBox: Codable, Sendable, Equatable {
    public var id: String
    public var text: String
    public var frame: BoxFrame
    /// Partial theme: only the fields this box overrides.
    public var style: [String: JSONValue]?
    public var extra: [String: JSONValue] = [:]
    static let known: Set<String> = ["id", "text", "frame", "style"]
}
extension TextBox {
    public init(from decoder: Decoder) throws {
        var c = try Reader(decoder)
        id = try c.need("id"); text = c.opt("text") ?? ""; frame = c.opt("frame") ?? .standard; style = c.opt("style")
        extra = try c.extras(Self.known)
    }
    public func encode(to encoder: Encoder) throws {
        var c = Writer(encoder)
        try c.put("id", id); try c.put("text", text); try c.put("frame", frame); try c.put("style", style)
        try c.putExtras(extra)
    }
}

public struct Slide: Codable, Sendable, Equatable {
    public var id: String
    public var label: String
    public var text: String
    public var footer: String?
    public var bg: Background?
    public var frame: BoxFrame?
    public var boxes: [TextBox]?
    public var presetId: String?
    public var style: [String: JSONValue]?
    public var audio: SlideAudio?
    public var media: SlideMedia?
    public var extra: [String: JSONValue] = [:]
    static let known: Set<String> = ["id", "label", "text", "footer", "bg", "frame", "boxes", "presetId", "style", "audio", "media"]
}
extension Slide {
    public init(from decoder: Decoder) throws {
        var c = try Reader(decoder)
        id = try c.need("id"); text = try c.need("text"); label = c.opt("label") ?? ""
        footer = c.opt("footer"); bg = c.opt("bg"); frame = c.opt("frame"); presetId = c.opt("presetId")
        style = c.opt("style"); audio = c.opt("audio"); media = c.opt("media")
        boxes = (try? lenientList(c, "boxes", as: TextBox.self))
        extra = try c.extras(Self.known)
    }
    public func encode(to encoder: Encoder) throws {
        var c = Writer(encoder)
        try c.put("id", id); try c.put("label", label); try c.put("text", text); try c.put("footer", footer)
        try c.put("bg", bg); try c.put("frame", frame); try c.put("boxes", boxes); try c.put("presetId", presetId)
        try c.put("style", style); try c.put("audio", audio); try c.put("media", media)
        try c.putExtras(extra)
    }
}

public struct AutoAdvance: Codable, Sendable, Equatable {
    public var seconds: Double
    public var loop: Bool
    public var extra: [String: JSONValue] = [:]
    static let known: Set<String> = ["seconds", "loop"]
}
extension AutoAdvance {
    public init(from decoder: Decoder) throws {
        var c = try Reader(decoder)
        seconds = try c.need("seconds"); loop = c.opt("loop") ?? false
        extra = try c.extras(Self.known)
    }
    public func encode(to encoder: Encoder) throws {
        var c = Writer(encoder)
        try c.put("seconds", seconds); try c.put("loop", loop)
        try c.putExtras(extra)
    }
}

/// A presentation: a song, or a generated scripture / media item.
public struct Song: Codable, Sendable, Equatable {
    public var id: String
    public var kind: String?
    public var title: String
    public var author: String
    public var slides: [Slide]
    public var bg: Background?
    public var presetId: String?
    public var style: [String: JSONValue]?
    public var mediaId: String?
    public var advance: AutoAdvance?
    public var extra: [String: JSONValue] = [:]
    static let known: Set<String> = ["id", "kind", "title", "author", "slides", "bg", "presetId", "style", "mediaId", "advance"]
}
extension Song {
    public init(from decoder: Decoder) throws {
        var c = try Reader(decoder)
        id = try c.need("id"); title = try c.need("title"); author = c.opt("author") ?? ""
        slides = try lenientList(c, "slides", as: Slide.self)
        kind = c.opt("kind"); bg = c.opt("bg"); presetId = c.opt("presetId"); style = c.opt("style")
        mediaId = c.opt("mediaId"); advance = c.opt("advance")
        extra = try c.extras(Self.known)
    }
    public func encode(to encoder: Encoder) throws {
        var c = Writer(encoder)
        try c.put("id", id); try c.put("kind", kind); try c.put("title", title); try c.put("author", author)
        try c.put("slides", slides); try c.put("bg", bg); try c.put("presetId", presetId); try c.put("style", style)
        try c.put("mediaId", mediaId); try c.put("advance", advance)
        try c.putExtras(extra)
    }
}

public struct SectionHeader: Codable, Sendable, Equatable {
    public var title: String
    public var color: String
    public var extra: [String: JSONValue] = [:]
    static let known: Set<String> = ["title", "color"]
}
extension SectionHeader {
    public init(from decoder: Decoder) throws {
        var c = try Reader(decoder)
        title = c.opt("title") ?? ""; color = c.opt("color") ?? "#555560"
        extra = try c.extras(Self.known)
    }
    public func encode(to encoder: Encoder) throws {
        var c = Writer(encoder)
        try c.put("title", title); try c.put("color", color)
        try c.putExtras(extra)
    }
}

/// A playlist entry: a presentation (`songId`) or a coloured section header.
public struct PlaylistItem: Codable, Sendable, Equatable {
    public var id: String
    public var songId: String?
    public var header: SectionHeader?
    public var macroId: String?
    public var extra: [String: JSONValue] = [:]
    static let known: Set<String> = ["id", "songId", "header", "macroId"]
}
extension PlaylistItem {
    public init(from decoder: Decoder) throws {
        var c = try Reader(decoder)
        id = try c.need("id"); songId = c.opt("songId"); header = c.opt("header"); macroId = c.opt("macroId")
        extra = try c.extras(Self.known)
    }
    public func encode(to encoder: Encoder) throws {
        var c = Writer(encoder)
        try c.put("id", id); try c.put("songId", songId); try c.put("header", header); try c.put("macroId", macroId)
        try c.putExtras(extra)
    }
}

/// One running order. `updatedAt` is epoch milliseconds.
public struct Service: Codable, Sendable, Equatable {
    public var id: String
    public var name: String
    public var date: String?
    public var items: [PlaylistItem]
    public var updatedAt: Double
    public var extra: [String: JSONValue] = [:]
    static let known: Set<String> = ["id", "name", "date", "items", "updatedAt"]
}
extension Service {
    public init(from decoder: Decoder) throws {
        var c = try Reader(decoder)
        id = try c.need("id"); name = try c.need("name"); date = c.opt("date"); updatedAt = c.opt("updatedAt") ?? 0
        items = try lenientList(c, "items", as: PlaylistItem.self)
        extra = try c.extras(Self.known)
    }
    public func encode(to encoder: Encoder) throws {
        var c = Writer(encoder)
        try c.put("id", id); try c.put("name", name); try c.put("date", date)
        try c.put("items", items); try c.put("updatedAt", updatedAt)
        try c.putExtras(extra)
    }
}

// Public initializers for models the apps create (the decoders above are how files are read).

extension SectionHeader {
    public init(title: String, color: String) { self.init(title: title, color: color, extra: [:]) }
}

extension PlaylistItem {
    public init(id: String, songId: String? = nil, header: SectionHeader? = nil, macroId: String? = nil) {
        self.init(id: id, songId: songId, header: header, macroId: macroId, extra: [:])
    }
}

extension Service {
    public init(id: String, name: String, date: String?, items: [PlaylistItem], updatedAt: Double) {
        self.init(id: id, name: name, date: date, items: items, updatedAt: updatedAt, extra: [:])
    }
}

extension LibraryLook {
    public init(theme: Theme, presets: [TextPreset]) { self.init(theme: theme, presets: presets, extra: [:]) }
    /// A new library's look: the default theme and the starting presets.
    public static var standard: LibraryLook { LibraryLook(theme: .default, presets: TextPreset.defaults) }
}
