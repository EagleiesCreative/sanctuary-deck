import AppKit
import Foundation
import Observation
import StagecastCore

/// Everything the operator window and the outputs share: the library, what is live, and the frame the
/// outputs draw. Every action that changes what is live rebuilds the frame and hands it to `onFrame`.
@MainActor @Observable
final class AppModel {
    let library: LibraryStore
    var show = ShowState()
    private(set) var shownServiceID = ""
    var message = ""
    private(set) var frame = Frame.empty
    private(set) var lastError: String?
    /// Where the remembered library folder should be, when it is not there now (the first-run panel offers "Try again").
    private(set) var unavailablePath: String?
    /// Where the show was when the app last quit, offered at start (nil once answered or after any move).
    private(set) var pendingResume: ResumeOffer?

    struct ResumeOffer: Equatable {
        var item: Int
        var slide: Int
        var title: String
    }

    @ObservationIgnored var onFrame: ((Frame) -> Void)?
    /// How the announcement loop waits (replaced by tests with a clock they wind by hand).
    @ObservationIgnored var sleep: (Duration) async throws -> Void = { try await Task.sleep(for: $0) }
    @ObservationIgnored private var advanceTask: Task<Void, Never>?
    @ObservationIgnored private var didStart = false
    @ObservationIgnored var prefs: Preferences
    @ObservationIgnored private let defaults: UserDefaults
    /// The id of the live playlist entry, noted before a service changes elsewhere so it can be found again.
    @ObservationIgnored private var liveItemIDBeforeIncoming: String?

    init(defaults: UserDefaults = .standard, machine: String = ProcessInfo.processInfo.hostName) {
        self.defaults = defaults
        prefs = Preferences(defaults: defaults)
        library = LibraryStore(machine: machineName(from: machine))
    }

    // MARK: derived

    /// True until a library folder is open (the first-run screen shows).
    var needsFolder: Bool { library.folderURL == nil }

    /// The presentation of the highlighted playlist entry, whose slides the Show view lists.
    var selectedSong: Song? { ctx.itemSong(show.selected) }

    var shownItems: [PlaylistItem] { library.services.first { $0.id == shownServiceID }?.items ?? [] }

    var ctx: ShowContext {
        ShowContext(playlist: shownItems, services: library.services, songs: library.songs, shownServiceID: shownServiceID)
    }

    // MARK: choosing the library folder

    /// Asks for an existing library folder, remembers it and opens it.
    func chooseLibraryFolder() {
        let panel = NSOpenPanel()
        panel.canChooseDirectories = true
        panel.canChooseFiles = false
        panel.canCreateDirectories = true
        panel.prompt = "Choose"
        panel.message = "Choose your Stagecast library folder (a shared Google Drive or Dropbox folder works)."
        guard panel.runModal() == .OK, let url = panel.url else { return }
        open(remembering: url)
    }

    /// Asks where to make a new, empty library folder, then opens it.
    func createLibraryFolder() {
        let panel = NSSavePanel()
        panel.nameFieldStringValue = "Stagecast Library"
        panel.prompt = "Create"
        panel.canCreateDirectories = true
        guard panel.runModal() == .OK, let url = panel.url else { return }
        do { try FileManager.default.createDirectory(at: url, withIntermediateDirectories: true) }
        catch { lastError = error.localizedDescription; return }
        open(remembering: url)
    }

    private func open(remembering url: URL) {
        try? FolderAccess.remember(url, defaults: defaults)
        Task { await openLibrary(url) }
    }

    // MARK: opening

    /// The folder named by `-StagecastLibrary <path>` on the command line (used for testing), if any.
    static var launchFolder: URL? {
        UserDefaults.standard.string(forKey: "StagecastLibrary").map { URL(fileURLWithPath: $0) }
    }

    /// Opens the folder given on the command line, else the remembered one. Runs once: a second window
    /// asking again must not reset the live show.
    func start() async {
        guard !didStart else { return }
        didStart = true
        if let url = Self.launchFolder { await openLibrary(url); return }
        switch FolderAccess.restore(defaults: defaults) {
        case .none: break
        case .ready(let url): await openLibrary(url)
        case .unavailable(let path):
            unavailablePath = path
            lastError = "The library folder isn't available\(path.isEmpty ? "" : ": \(path)"). If it is on a drive or a sync app that has not started, try again once it has."
        }
    }

    /// "Try again" on the first-run panel.
    func retryLibrary() async {
        didStart = false
        unavailablePath = nil
        lastError = nil
        await start()
    }

    func openLibrary(_ url: URL) async {
        library.beforeIncoming = { [weak self] kind, id in self?.beforeIncoming(kind, id) }
        library.onIncoming = { [weak self] _ in self?.afterIncoming() }
        do { try await library.open(folder: url) }
        catch {
            lastError = (error as? LibraryError)?.message ?? error.localizedDescription
            return
        }
        lastError = nil
        unavailablePath = nil
        stopAdvance()
        show = ShowState()
        shownServiceID = defaultService(library.services, today: isoDay(Date(), calendar: Self.utc))?.id ?? ""
        // A different library starts with a blank screen: the outputs must not keep showing the old one's slide.
        rebuildFrame(push: true)
        pendingResume = loadResumeOffer()
    }

    private static let utc: Calendar = {
        var c = Calendar(identifier: .gregorian)
        c.timeZone = TimeZone(identifier: "UTC")!
        return c
    }()

    // MARK: another computer changed something

    /// Called before the library replaces an item: hold the song on air, and note the live entry.
    private func beforeIncoming(_ kind: ItemKind, _ id: String) {
        switch kind {
        case .song:
            if show.held == nil, show.item >= 0, let live = ctx.liveSong(show), live.id == id { show.held = live }
        case .service:
            let items = ctx.liveItems(show)
            if show.item >= 0, items.indices.contains(show.item), (show.serviceID.isEmpty ? shownServiceID : show.serviceID) == id {
                liveItemIDBeforeIncoming = items[show.item].id
            }
        case .look:
            break
        }
    }

    private func afterIncoming() {
        if !shownServiceID.isEmpty, !library.services.contains(where: { $0.id == shownServiceID }) {
            shownServiceID = defaultService(library.services, today: isoDay(Date(), calendar: Self.utc))?.id ?? ""
        }
        if let id = liveItemIDBeforeIncoming {
            liveItemIDBeforeIncoming = nil
            if let at = ctx.liveItems(show).firstIndex(where: { $0.id == id }) { show.item = at }
        }
        // The screen keeps showing what it showed; the next move picks up the new version.
    }

    // MARK: moving the show

    /// Going live on a presentation starts its announcement loop, if it has one.
    func goLive(item: Int, slide: Int) { go(item, slide, play: true) }

    /// A slide card was clicked. A card of the live song while another service is shown steps within that song
    /// instead of looking the position up in the shown service.
    func openSlide(_ slide: Int, item: Int, fromLive: Bool) {
        if fromLive, show.item >= 0, !ctx.liveOnShown(show) {
            stopAdvance()
            show.jumpToSlide(slide, in: ctx)
            afterMove(play: false)
        } else {
            goLive(item: item, slide: slide)
        }
    }

    /// Next starts a loop only when it moves onto another presentation; a step within one is manual and stops it.
    func next() {
        stopAdvance()
        let before = show.item
        show.next(in: ctx)
        afterMove(play: show.item != before)
    }

    func prev() { stopAdvance(); show.prev(in: ctx); afterMove(play: false) }
    func clearSlide() { stopAdvance(); show.clearSlide(); afterMove(play: false) }
    func clearAll() { stopAdvance(); show.clearAll(); message = ""; afterMove(play: false) }
    func toggleBlackout() { stopAdvance(); show.toggleBlackout(); commit() }
    func toggleClear() { stopAdvance(); show.toggleClear(); commit() }

    private func go(_ item: Int, _ slide: Int, play: Bool) {
        stopAdvance()
        show.goLive(item: item, slide: slide, in: ctx)
        afterMove(play: play)
    }

    /// After a move of the show: remember it, withdraw the resume offer, redraw, and start a loop if asked.
    private func afterMove(play: Bool) {
        rememberLive()
        pendingResume = nil
        commit()
        if play { scheduleAdvance() }
    }

    // MARK: announcement loops

    func stopAdvance() {
        advanceTask?.cancel()
        advanceTask = nil
    }

    /// A presentation with "advance every N seconds" steps to its next slide by itself (and loops, if set).
    private func scheduleAdvance() {
        guard show.item >= 0, ctx.liveOnShown(show), shownItems.indices.contains(show.item), let song = ctx.itemSong(show.item),
              let advance = song.advance, !song.slides.isEmpty,
              nextAuto(slide: show.slide, count: song.slides.count, loop: advance.loop) != nil else { return }
        let entryID = shownItems[show.item].id           // the entry, not its position: a drag moves the position
        let seconds = advance.seconds
        advanceTask = Task { [weak self] in
            do { try await self?.sleep(.seconds(seconds)) } catch { return }
            guard !Task.isCancelled, let self else { return }
            self.advance(entryID: entryID)
        }
    }

    /// The loop's timer fired. It follows its own entry; if that entry is gone, or another service is shown now, it stops.
    private func advance(entryID: String) {
        guard ctx.liveOnShown(show), let index = shownItems.firstIndex(where: { $0.id == entryID }),
              let song = ctx.itemSong(index), let advance = song.advance,
              let to = nextAuto(slide: show.slide, count: song.slides.count, loop: advance.loop) else { return }
        go(index, to, play: true)
    }

    // MARK: resuming after a restart

    private func rememberLive() {
        let items = ctx.liveItems(show)
        let id = show.item >= 0 && items.indices.contains(show.item) ? items[show.item].id : nil
        let memory = LiveMemory(itemID: id, slide: show.slide, at: Self.nowMs)
        if let data = try? JSONEncoder().encode(memory) { defaults.set(data, forKey: "liveMemory") }
    }

    private func loadResumeOffer() -> ResumeOffer? {
        guard let data = defaults.data(forKey: "liveMemory"), let memory = try? JSONDecoder().decode(LiveMemory.self, from: data),
              let r = memory.resumable(items: shownItems, slideCount: { id in library.songs.first { $0.id == id }?.slides.count ?? 0 }, now: Self.nowMs)
        else { return nil }
        return ResumeOffer(item: r.item, slide: r.slide, title: ctx.itemSong(r.item)?.title ?? "")
    }

    /// Goes live where the show was, without starting an announcement loop.
    func resume() {
        guard let offer = pendingResume else { return }
        pendingResume = nil
        go(offer.item, offer.slide, play: false)
    }

    func dismissResume() { pendingResume = nil }

    // MARK: playlist and services

    func addToPlaylist(songID: String, at: Int? = nil) {
        editPlaylist(create: true) { $0.add(songID: songID, at: at, makeID: Self.newID) }
    }

    func addSection() { editPlaylist(create: true) { $0.addSection(makeID: Self.newID) } }
    func moveItem(_ i: Int, to j: Int) { editPlaylist(create: false) { $0.move(i, to: j) } }
    func removeItem(_ i: Int) { editPlaylist(create: false) { $0.remove(i) } }
    func renameSection(_ i: Int, to title: String) { editPlaylist(create: false) { $0.rename(section: i, to: title) } }

    /// Highlights a playlist entry (it is not shown on the outputs until the operator goes live).
    func select(item i: Int) {
        guard shownItems.indices.contains(i) else { return }
        show.selected = i
    }

    /// Moves an entry the way a drag does: to `dest`, counted before it was taken out. Done as adjacent
    /// swaps so the live slide follows its entry exactly.
    func moveItem(from i: Int, insertingAt dest: Int) {
        let target = dest > i ? dest - 1 : dest
        var current = i
        while current != target, shownItems.indices.contains(current) {
            let step = target > current ? current + 1 : current - 1
            guard shownItems.indices.contains(step) else { break }
            moveItem(current, to: step)
            current = step
        }
    }

    func selectService(_ id: String) {
        guard library.services.contains(where: { $0.id == id }) else { return }
        shownServiceID = id
        show.selected = -1
        commit()
    }

    func newService(name: String, date: String?) {
        let service = Service(id: Self.newID(), name: name, date: date, items: [], updatedAt: Self.nowMs)
        library.save(service: service)
        selectService(service.id)
    }

    private static func newID() -> String { UUID().uuidString.lowercased() }
    private static var nowMs: Double { Date().timeIntervalSince1970 * 1000 }

    /// Edits the shown service's items together with the live state, then saves the service.
    private func editPlaylist(create: Bool, _ body: (inout ShowPlaylist) -> Void) {
        if create && !library.services.contains(where: { $0.id == shownServiceID }) {
            let first = Service(id: Self.newID(), name: "Service", date: nil, items: [], updatedAt: Self.nowMs)
            library.save(service: first)
            shownServiceID = first.id
        }
        guard var service = library.services.first(where: { $0.id == shownServiceID }) else { return }
        var list = ShowPlaylist(items: service.items, show: show, shownServiceID: shownServiceID, serviceIDs: Set(library.services.map(\.id)))
        let before = list.items
        body(&list)
        show = list.show
        if list.items != before {
            service.items = list.items
            service.updatedAt = Self.nowMs
            library.save(service: service)
        }
        commit()
    }

    // MARK: frames

    private func commit() { rebuildFrame(push: true) }

    private func rebuildFrame(push: Bool) {
        frame = buildFrame(show: show, ctx: ctx, look: library.look, message: message,
                           transition: prefs.transitionKind, transitionMs: prefs.transitionMs)
        if push { onFrame?(frame) }
    }
}
