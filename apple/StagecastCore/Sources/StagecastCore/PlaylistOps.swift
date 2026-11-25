import Foundation

/// The colours new section headers cycle through (SECTION_COLORS in types.ts).
public let sectionColors = ["#6b6a2f", "#2f6b45", "#2b5ea8", "#7b3f35", "#5d4682", "#555560"]

/// A playlist and the live state edited together, so an edit never leaves the live slide pointing at
/// the wrong entry (a port of the operations in src/operator/playlist.ts, without the dialogs).
public struct ShowPlaylist: Sendable, Equatable {
    public var items: [PlaylistItem]
    public var show: ShowState
    /// The service whose items these are.
    public var shownServiceID: String
    /// Every service that exists; a live item whose service is gone counts as being in this one.
    public var serviceIDs: Set<String>

    public init(items: [PlaylistItem], show: ShowState, shownServiceID: String, serviceIDs: Set<String>) {
        self.items = items; self.show = show; self.shownServiceID = shownServiceID; self.serviceIDs = serviceIDs
    }

    /// True when nothing is live or the live item is in this playlist, so `show.item` indexes `items`.
    private var liveIsHere: Bool {
        show.item < 0 || show.serviceID.isEmpty || show.serviceID == shownServiceID || !serviceIDs.contains(show.serviceID)
    }

    /// Adds a presentation at `at` (default: the end) and selects it. Returns where it went.
    @discardableResult
    public mutating func add(songID: String, at: Int? = nil, makeID: () -> String) -> Int {
        let index = max(0, min(at ?? items.count, items.count))
        items.insert(PlaylistItem(id: makeID(), songId: songID), at: index)
        if liveIsHere && show.item >= index { show.item += 1 }   // keep the live slide on the same entry
        show.selected = index
        return index
    }

    /// Swaps entry `i` with entry `j`.
    public mutating func move(_ i: Int, to j: Int) {
        guard items.indices.contains(i), items.indices.contains(j) else { return }
        items.swapAt(i, j)
        func remap(_ k: Int) -> Int { k == i ? j : k == j ? i : k }
        if liveIsHere { show.item = remap(show.item) }
        show.selected = remap(show.selected)
    }

    /// Removes an entry (the app asks first while something is live).
    public mutating func remove(_ i: Int) {
        guard items.indices.contains(i) else { return }
        let here = liveIsHere
        items.remove(at: i)
        if here {
            if show.item == i { show.item = -1; show.slide = -1 }
            else if show.item > i { show.item -= 1 }
        }
        if show.selected >= items.count { show.selected = items.count - 1 }
    }

    /// Adds a coloured section header at the end. Returns its index.
    @discardableResult
    public mutating func addSection(makeID: () -> String) -> Int {
        let colour = sectionColors[items.filter { $0.header != nil }.count % sectionColors.count]
        items.append(PlaylistItem(id: makeID(), header: SectionHeader(title: "New section", color: colour)))
        return items.count - 1
    }

    public mutating func rename(section i: Int, to title: String) {
        guard items.indices.contains(i), items[i].header != nil else { return }
        items[i].header?.title = title
    }
}
