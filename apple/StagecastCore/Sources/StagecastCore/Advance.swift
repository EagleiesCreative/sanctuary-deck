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
    // Anything under half a second rounds to 0 (off); anything absurd is capped (about 31 years) so it can't overflow.
    guard !text.isEmpty, let value = Double(text), value.isFinite, value >= 0.5 else { return nil }
    return max(minAdvanceSeconds, Int(min(value.rounded(), 1_000_000_000)))
}
