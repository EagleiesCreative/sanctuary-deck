import Foundation

/// What was live, remembered so the show can resume after a crash or restart (`rememberLive` in navigation.ts).
public struct LiveMemory: Codable, Equatable, Sendable {
    public var itemID: String?
    public var slide: Int
    /// When it was remembered, in epoch milliseconds.
    public var at: Double

    /// A memory older than this is not offered (3 hours).
    public static let maxAgeMs: Double = 3 * 60 * 60 * 1000

    public init(itemID: String?, slide: Int, at: Double) {
        self.itemID = itemID; self.slide = slide; self.at = at
    }

    /// Where to resume in `items`, or nil: the entry must still exist as a presentation, have that
    /// slide (`slideCount` gives a presentation's slide count), and be remembered under 3 hours ago.
    public func resumable(items: [PlaylistItem], slideCount: (String) -> Int, now: Double) -> (item: Int, slide: Int)? {
        guard let itemID, now >= at, now - at <= Self.maxAgeMs,
              let index = items.firstIndex(where: { $0.id == itemID }), let songID = items[index].songId,
              slide >= 0, slide < slideCount(songID) else { return nil }
        return (index, slide)
    }
}
