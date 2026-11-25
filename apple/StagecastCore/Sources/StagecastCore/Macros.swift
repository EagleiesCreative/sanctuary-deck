import Foundation

// Macros: describe their actions in plain words, and drop actions that point at deleted things
// (src/shared/macros.ts and the MacroAction type in types.ts).

public enum MusicOp: String, Sendable { case play, stop }
public enum CountdownOp: String, Sendable { case start, pause, reset }
public enum ClearWhat: String, Sendable { case slide, props, all }

/// One step of a macro. An action this version doesn't know (or that carries extra fields) is
/// `.unknown`, kept exactly as read so it is written back unchanged.
public enum MacroAction: Codable, Sendable, Equatable {
    case music(op: MusicOp, playlistId: String?)
    case countdown(id: String, op: CountdownOp)
    case overlay(id: String, on: Bool)
    case lowerThird(on: Bool)
    case message(text: String)
    case clear(what: ClearWhat)
    case blackout(on: Bool)
    case goLive(itemId: String)
    case stopCue
    case unknown(JSONValue)

    public init(from decoder: Decoder) throws {
        let raw = try JSONValue(from: decoder)
        self = Self.known(raw) ?? .unknown(raw)
    }

    private static func known(_ raw: JSONValue) -> MacroAction? {
        guard case .object(let o) = raw, case .string(let verb)? = o["do"] else { return nil }
        func str(_ k: String) -> String? { if case .string(let s)? = o[k] { s } else { nil } }
        func bool(_ k: String) -> Bool? { if case .bool(let b)? = o[k] { b } else { nil } }
        func keys(_ extra: String...) -> Bool { Set(o.keys) == Set(["do"] + extra) }
        switch verb {
        case "music":
            guard let op = str("op").flatMap(MusicOp.init) else { return nil }
            if keys("op") { return .music(op: op, playlistId: nil) }
            if keys("op", "playlistId"), let id = str("playlistId") { return .music(op: op, playlistId: id) }
        case "countdown":
            if keys("id", "op"), let id = str("id"), let op = str("op").flatMap(CountdownOp.init) { return .countdown(id: id, op: op) }
        case "overlay":
            if keys("id", "on"), let id = str("id"), let on = bool("on") { return .overlay(id: id, on: on) }
        case "lowerThird":
            if keys("on"), let on = bool("on") { return .lowerThird(on: on) }
        case "message":
            if keys("text"), let t = str("text") { return .message(text: t) }
        case "clear":
            if keys("what"), let w = str("what").flatMap(ClearWhat.init) { return .clear(what: w) }
        case "blackout":
            if keys("on"), let on = bool("on") { return .blackout(on: on) }
        case "goLive":
            if keys("itemId"), let id = str("itemId") { return .goLive(itemId: id) }
        case "stopCue":
            if keys() { return .stopCue }
        default: break
        }
        return nil
    }

    public func encode(to encoder: Encoder) throws {
        func obj(_ verb: String, _ pairs: [String: JSONValue] = [:]) -> JSONValue {
            .object(pairs.merging(["do": .string(verb)]) { a, _ in a })
        }
        let value: JSONValue
        switch self {
        case .music(let op, let id): value = obj("music", ["op": .string(op.rawValue)].merging(id.map { ["playlistId": .string($0)] } ?? [:]) { a, _ in a })
        case .countdown(let id, let op): value = obj("countdown", ["id": .string(id), "op": .string(op.rawValue)])
        case .overlay(let id, let on): value = obj("overlay", ["id": .string(id), "on": .bool(on)])
        case .lowerThird(let on): value = obj("lowerThird", ["on": .bool(on)])
        case .message(let t): value = obj("message", ["text": .string(t)])
        case .clear(let w): value = obj("clear", ["what": .string(w.rawValue)])
        case .blackout(let on): value = obj("blackout", ["on": .bool(on)])
        case .goLive(let id): value = obj("goLive", ["itemId": .string(id)])
        case .stopCue: value = obj("stopCue")
        case .unknown(let v): value = v
        }
        try value.encode(to: encoder)
    }
}

/// A named button that runs several actions at once.
public struct Macro: Codable, Sendable, Equatable {
    public var id: String
    public var name: String
    public var color: String
    public var actions: [MacroAction]
    public var extra: [String: JSONValue] = [:]
    static let known: Set<String> = ["id", "name", "color", "actions"]
}
extension Macro {
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: DynamicKey.self)
        id = try c.need("id"); name = c.opt("name") ?? ""; color = c.opt("color") ?? "#555560"
        actions = try lenientList(c, "actions", as: MacroAction.self)
        extra = try c.extras(Self.known)
    }
    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: DynamicKey.self)
        try c.put("id", id); try c.put("name", name); try c.put("color", color); try c.put("actions", actions)
        try c.putExtras(extra, known: Self.known)
    }
}

/// What a macro's actions can point at.
public struct MacroRefs: Sendable {
    public var countdowns: [Countdown]
    public var overlays: [(id: String, name: String)]
    public var musicPlaylists: [(id: String, name: String)]
    public var playlist: [PlaylistItem]
    public var songs: [Song]
    public init(countdowns: [Countdown], overlays: [(id: String, name: String)], musicPlaylists: [(id: String, name: String)], playlist: [PlaylistItem], songs: [Song]) {
        self.countdowns = countdowns; self.overlays = overlays; self.musicPlaylists = musicPlaylists; self.playlist = playlist; self.songs = songs
    }
}

private let deleted = "(deleted)"

private func itemName(_ refs: MacroRefs, _ itemId: String) -> String {
    guard let item = refs.playlist.first(where: { $0.id == itemId }) else { return deleted }
    if let header = item.header { return header.title }
    return refs.songs.first(where: { $0.id == item.songId })?.title ?? deleted
}

/// One line a volunteer can read, e.g. "Start countdown “Service start”".
public func describeAction(_ a: MacroAction, _ refs: MacroRefs) -> String {
    switch a {
    case .music(let op, let id):
        return op == .play ? "Play music “\(refs.musicPlaylists.first { $0.id == id }?.name ?? deleted)”" : "Fade out the music"
    case .countdown(let id, let op):
        let verb = op == .start ? "Start" : op == .pause ? "Pause" : "Reset"
        return "\(verb) countdown “\(refs.countdowns.first { $0.id == id }?.name ?? deleted)”"
    case .overlay(let id, let on):
        return "\(on ? "Show" : "Hide") overlay “\(refs.overlays.first { $0.id == id }?.name ?? deleted)”"
    case .lowerThird(let on): return on ? "Show the lower third" : "Hide the lower third"
    case .message(let text): return text.isEmpty ? "Clear the stage message" : "Stage message “\(text)”"
    case .clear(let what): return what == .slide ? "Clear the slide" : what == .props ? "Clear props" : "Clear everything"
    case .blackout(let on): return on ? "Blackout on" : "Blackout off"
    case .goLive(let id): return "Go live: “\(itemName(refs, id))”"
    case .stopCue: return "Stop slide audio"
    case .unknown: return "Unknown action"
    }
}

/// Whether an action still points at things that exist.
private func isValid(_ a: MacroAction, _ refs: MacroRefs) -> Bool {
    switch a {
    case .music(let op, let id): return op != .play || refs.musicPlaylists.contains { $0.id == id }
    case .countdown(let id, _): return refs.countdowns.contains { $0.id == id }
    case .overlay(let id, _): return refs.overlays.contains { $0.id == id }
    case .goLive(let id): return refs.playlist.contains { $0.id == id && $0.songId != nil }
    default: return true
    }
}

/// Macros without actions that point at deleted countdowns, overlays, music playlists or playlist items.
public func cleanMacros(_ macros: [Macro], _ refs: MacroRefs) -> [Macro] {
    macros.map { var m = $0; m.actions = m.actions.filter { isValid($0, refs) }; return m }
}
