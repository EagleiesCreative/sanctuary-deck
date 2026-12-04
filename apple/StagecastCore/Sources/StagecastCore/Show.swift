import Foundation

// What is live and how the operator moves it: a port of the pure parts of src/operator/state.ts and
// navigation.ts. Audio, media, macros and announcement-loop timers are the app's job.

/// What navigation needs to know about the library: the playlist on show, all services and songs.
public struct ShowContext: Sendable {
    public var playlist: [PlaylistItem]
    public var services: [Service]
    public var songs: [Song]
    /// The service whose items are `playlist`.
    public var shownServiceID: String

    public init(playlist: [PlaylistItem], services: [Service], songs: [Song], shownServiceID: String) {
        self.playlist = playlist; self.services = services; self.songs = songs; self.shownServiceID = shownServiceID
    }

    public func song(_ id: String?) -> Song? { id.flatMap { id in songs.first { $0.id == id } } }

    /// The presentation at `index` of the shown playlist (nil for a section header or a bad index).
    public func itemSong(_ index: Int) -> Song? {
        playlist.indices.contains(index) ? song(playlist[index].songId) : nil
    }

    /// The next (`dir` 1) or previous (-1) entry that is a presentation; section headers are skipped.
    public func stepItem(from: Int, dir: Int) -> Int {
        var i = from + dir
        while i >= 0 && i < playlist.count {
            if isShowable(i) { return i }
            i += dir
        }
        return -1
    }

    /// A presentation with at least one slide. One without slides can't go live, so Next and Previous
    /// step over it instead of getting stuck there.
    private func isShowable(_ index: Int) -> Bool { itemSong(index).map { !$0.slides.isEmpty } ?? false }

    public var firstSong: Int { isShowable(0) ? 0 : stepItem(from: 0, dir: 1) }

    /// The running order the live item indexes into (the shown one, unless the operator switched
    /// services while live; a service that has since gone falls back to the shown one).
    public func liveItems(_ show: ShowState) -> [PlaylistItem] {
        guard !show.serviceID.isEmpty, let service = services.first(where: { $0.id == show.serviceID }) else { return playlist }
        return service.items
    }

    /// True when nothing is live or the live item is in the service on show.
    public func liveOnShown(_ show: ShowState) -> Bool {
        show.item < 0 || show.serviceID.isEmpty || show.serviceID == shownServiceID || !services.contains { $0.id == show.serviceID }
    }

    public func liveSong(_ show: ShowState) -> Song? {
        if let held = show.held { return held }
        let items = liveItems(show)
        return items.indices.contains(show.item) ? song(items[show.item].songId) : nil
    }
}

public struct ShowState: Sendable, Equatable {
    public var item = -1
    public var slide = -1
    public var blackout = false
    public var clearText = false
    /// The service the live item belongs to; it stays live while another service is shown.
    public var serviceID = ""
    /// The live song as it was when another computer changed it: the screen keeps showing this until
    /// the operator moves, so a shared edit never jumps the show.
    public var held: Song?
    /// The playlist entry highlighted in the operator window.
    public var selected = -1

    public init(item: Int = -1, slide: Int = -1, blackout: Bool = false, clearText: Bool = false,
                serviceID: String = "", held: Song? = nil, selected: Int = -1) {
        self.item = item; self.slide = slide; self.blackout = blackout; self.clearText = clearText
        self.serviceID = serviceID; self.held = held; self.selected = selected
    }

    /// Shows a slide of a presentation in the shown playlist. A missing song or slide is ignored.
    public mutating func goLive(item: Int, slide: Int, in ctx: ShowContext) {
        guard let song = ctx.itemSong(item), song.slides.indices.contains(slide) else { return }
        held = nil
        self.item = item
        serviceID = ctx.shownServiceID
        self.slide = slide
        blackout = false
        clearText = false
        selected = item
    }

    public mutating func next(in ctx: ShowContext) {
        if item < 0 {
            let start = ctx.itemSong(selected).map { !$0.slides.isEmpty } == true ? selected : ctx.firstSong
            if start >= 0 { goLive(item: start, slide: 0, in: ctx) }
            return
        }
        if !ctx.liveOnShown(self) {
            // The live item is in another service than the one on show: finish its slides, then carry on here.
            if let song = ctx.liveSong(self), slide + 1 < song.slides.count { stepLiveSlide(1) }
            else if ctx.firstSong >= 0 { goLive(item: ctx.firstSong, slide: 0, in: ctx) }
            return
        }
        if let song = ctx.itemSong(item), slide + 1 < song.slides.count {
            goLive(item: item, slide: slide + 1, in: ctx)
            return
        }
        let following = ctx.stepItem(from: item, dir: 1)
        if following >= 0 { goLive(item: following, slide: 0, in: ctx) }
    }

    public mutating func prev(in ctx: ShowContext) {
        if item < 0 { return }
        if !ctx.liveOnShown(self) {
            if slide > 0 { stepLiveSlide(-1) }
            return
        }
        if slide > 0 {
            goLive(item: item, slide: slide - 1, in: ctx)
            return
        }
        let before = ctx.stepItem(from: item, dir: -1)
        if let song = ctx.itemSong(before) { goLive(item: before, slide: max(0, song.slides.count - 1), in: ctx) }
    }

    /// Moves through the live item's slides while another service is on show.
    private mutating func stepLiveSlide(_ dir: Int) {
        held = nil
        slide += dir
        blackout = false
        clearText = false
    }

    /// Takes the slide off screen but keeps the rest (props) up.
    public mutating func clearSlide() {
        held = nil
        item = -1
        slide = -1
        clearText = false
    }

    /// Clears the slide and the blackout (the app also clears props, media and audio).
    public mutating func clearAll() {
        blackout = false
        clearSlide()
    }

    /// Jumps to a slide of the live presentation (a slide card of the live song). While another service is
    /// shown this stays inside the live item, as Next and Previous do.
    public mutating func jumpToSlide(_ target: Int, in ctx: ShowContext) {
        guard item >= 0, let song = ctx.liveSong(self), song.slides.indices.contains(target) else { return }
        if ctx.liveOnShown(self) { goLive(item: item, slide: target, in: ctx); return }
        stepLiveSlide(target - slide)
    }

    public mutating func toggleBlackout() { blackout.toggle() }
    public mutating func toggleClear() { clearText.toggle() }
}
