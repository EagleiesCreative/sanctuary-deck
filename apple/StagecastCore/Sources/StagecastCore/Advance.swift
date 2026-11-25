import Foundation

// Announcement loops: a presentation that steps to its next slide on its own (src/shared/advance.ts).

/// Shortest step allowed, in seconds, so a typo can't flash slides.
public let minAdvanceSeconds = 2

/// The slide an auto-advancing presentation goes to next, or nil when it should stop.
public func nextAuto(slide: Int, count: Int, loop: Bool) -> Int? {
    if count <= 1 { return nil }
    if slide + 1 < count { return slide + 1 }
    return loop ? 0 : nil
}

/// Cleans a typed "advance every" value: whole seconds, at least the minimum; empty or 0 means off.
public func advanceSeconds(_ raw: String) -> Int? {
    let text = raw.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !text.isEmpty, let value = Double(text), value.isFinite else { return nil }
    let n = Int(value.rounded())
    return n <= 0 ? nil : max(minAdvanceSeconds, n)
}
