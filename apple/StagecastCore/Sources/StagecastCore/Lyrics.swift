import Foundation

// Pasted lyrics <-> slides, a port of the lyrics functions in src/shared/store.ts.

/// What JavaScript's `trim()` strips: whitespace, line breaks and the byte-order mark.
private let jsWhitespace: CharacterSet = CharacterSet.whitespacesAndNewlines.union(CharacterSet(charactersIn: "\u{FEFF}"))
private func jsTrim(_ s: String) -> String { s.trimmingCharacters(in: jsWhitespace) }

/// True for a line like `[Verse 1]` (the regex `^\[(.+)\]$`).
private func isSectionTag(_ line: String) -> Bool { line.count >= 3 && line.hasPrefix("[") && line.hasSuffix("]") }

/// Blocks are separated by blank lines (lines of only whitespace); each is trimmed, empty ones dropped.
private func blocks(_ raw: String) -> [[String]] {
    var out: [[String]] = []
    var current: [String] = []
    func flush() {
        if !current.isEmpty {
            let block = jsTrim(current.joined(separator: "\n"))
            if !block.isEmpty { out.append(block.components(separatedBy: "\n")) }
            current = []
        }
    }
    for line in raw.replacingOccurrences(of: "\r\n", with: "\n").components(separatedBy: "\n") {
        if jsTrim(line).isEmpty { flush() } else { current.append(line) }
    }
    flush()
    return out
}

/// Turns pasted lyrics into slides. A first line like `[Verse 1]` becomes the slide label; a slide
/// without its own tag continues the previous section.
public func parseLyrics(_ raw: String, makeID: () -> String = { UUID().uuidString.lowercased() }) -> [Slide] {
    var section: String?
    return blocks(raw).enumerated().map { i, lines in
        let tagged = isSectionTag(lines[0])
        if tagged { section = jsTrim(String(lines[0].dropFirst().dropLast())) }
        let text = jsTrim((tagged ? Array(lines.dropFirst()) : lines).joined(separator: "\n"))
        return Slide(id: makeID(), label: section ?? "Slide \(i + 1)", text: text)
    }
}

/// Regroups lyrics so each slide holds at most `perSlide` lines. A `[Section]` tag stays on the first
/// slide of its section; the extra slides continue it.
public func reflowLyrics(_ raw: String, perSlide: Int) -> String {
    let n = max(1, perSlide)
    var out: [String] = []
    for var lines in blocks(raw) {
        var tag: String?
        if isSectionTag(jsTrim(lines[0])) { tag = jsTrim(lines.removeFirst()) }
        let body = lines.map(jsTrim).filter { !$0.isEmpty }
        if body.isEmpty {
            if let tag { out.append(tag) }
            continue
        }
        for start in stride(from: 0, to: body.count, by: n) {
            let chunk = body[start..<min(start + n, body.count)].joined(separator: "\n")
            out.append(start == 0 && tag != nil ? "\(tag!)\n\(chunk)" : chunk)
        }
    }
    return out.joined(separator: "\n\n")
}

/// A short title for pasted text: its first non-empty line that isn't a `[Section]` tag.
public func titleFromText(_ raw: String, fallback: String = "Untitled") -> String {
    for line in raw.replacingOccurrences(of: "\r\n", with: "\n").components(separatedBy: "\n") {
        let t = jsTrim(line)
        if !t.isEmpty && !isSectionTag(t) { return t.count > 60 ? String(t.prefix(57)) + "…" : t }
    }
    return fallback
}

public func slidesToLyrics(_ slides: [Slide]) -> String {
    slides.map { "[\($0.label)]\n\($0.text)" }.joined(separator: "\n\n")
}

/// The media cue in force on slide `index`: the nearest slide at or before it that has one, so a
/// picture dropped on slide 1 stays behind slides 2, 3… until a slide brings its own.
public func mediaCueAt(slides: [Slide], index: Int) -> (cue: SlideMedia, from: Int)? {
    var k = min(index, slides.count - 1)
    while k >= 0 {
        if let cue = slides[k].media { return (cue, k) }
        k -= 1
    }
    return nil
}
