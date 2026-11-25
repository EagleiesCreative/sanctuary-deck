import Foundation
import Observation

/// The songs, services and look of one library folder, kept in step with the folder: edits are written
/// out (each write carries the hash it started from), other computers' changes are read in, and a
/// write that lost a race becomes a conflict copy. A port of src/operator/sync.ts, without the
/// first-join merge (the Mac and iPad apps always follow the folder).
@MainActor @Observable
public final class LibraryStore {
    public enum Status: Equatable, Sendable {
        case closed
        case ok(lastIncoming: Date?)
        case saving
        case offline
        case error(String)
    }

    public private(set) var songs: [Song] = []
    public private(set) var services: [Service] = []
    public private(set) var look: LibraryLook = .standard
    public private(set) var conflicts: [ConflictFile] = []
    public private(set) var status: Status = .closed
    public private(set) var folderURL: URL?

    /// Called before an item from another computer replaces ours, so the app can hold what is on air.
    @ObservationIgnored public var beforeIncoming: (@MainActor (ItemKind, String) -> Void)?
    /// Called after items from another computer were applied (their ids).
    @ObservationIgnored public var onIncoming: (@MainActor (Set<String>) -> Void)?

    @ObservationIgnored private let machine: String
    @ObservationIgnored private var folder: LibraryFolder?
    @ObservationIgnored private var watcher: FolderWatcher?
    @ObservationIgnored private var watchTask: Task<Void, Never>?
    /// The content hash each file had when this computer last read or wrote it.
    @ObservationIgnored private var hashes: [String: String] = [:]
    private enum Pending { case write(String), delete }
    @ObservationIgnored private var pending: [String: Pending] = [:]
    @ObservationIgnored private var inFlight: Set<String> = []
    @ObservationIgnored private var busyOps = 0
    @ObservationIgnored private var conflictsGeneration = 0
    /// How many writes were sent (tests use it to check that a failing write backs off).
    @ObservationIgnored private(set) var writeAttempts = 0
    @ObservationIgnored private var lastIncoming: Date?
    @ObservationIgnored private var offline = false
    @ObservationIgnored private var failure: String?
    @ObservationIgnored private var retryTask: Task<Void, Never>?

    public init(machine: String) { self.machine = machine }

    // MARK: opening

    /// Opens a library folder (setting it up if it is empty). `watch: false` skips the live watcher
    /// (used by tests that need to control timing).
    public func open(folder url: URL, watch: Bool = true) async throws {
        // Edits still on their way go to the folder they were made in before another one is opened.
        if folder != nil { await flush() }
        let f = LibraryFolder(root: url)
        let snapshot: Snapshot
        do { snapshot = try await Task.detached { try f.open() }.value }
        catch {
            // A failed change leaves the folder that is open as it was; only with nothing open is the error the status.
            if folder == nil {
                failure = (error as? LibraryError)?.message ?? error.localizedDescription
                updateStatus()
            }
            throw error
        }
        close()
        folder = f
        folderURL = url
        failure = nil
        songs = []; services = []; look = .standard; hashes = [:]
        for item in snapshot.items {
            if applyIncoming(songs: &songs, services: &services, look: &look, kind: item.kind, id: item.id, json: item.json) {
                hashes[key(item.kind, item.id)] = item.hash
            }
        }
        conflicts = snapshot.conflicts
        status = .ok(lastIncoming: nil)
        if watch { startWatching(f) }
    }

    public func close() {
        watchTask?.cancel(); watchTask = nil
        watcher?.stop(); watcher = nil
        retryTask?.cancel(); retryTask = nil
        folder = nil
        pending = [:]; inFlight = []
        offline = false; failure = nil; lastIncoming = nil
        status = .closed
    }

    // MARK: editing (writes go out in the background)

    public func save(song: Song) {
        if let at = songs.firstIndex(where: { $0.id == song.id }) { songs[at] = song } else { songs.append(song) }
        enqueue(key(.song, song.id), .write(Self.json(song)))
    }

    public func save(service: Service) {
        if let at = services.firstIndex(where: { $0.id == service.id }) { services[at] = service } else { services.append(service) }
        enqueue(key(.service, service.id), .write(Self.json(service)))
    }

    public func saveLook(_ new: LibraryLook? = nil) {
        if let new { look = new }
        enqueue("look", .write(Self.json(look)))
    }

    public func delete(songID: String) {
        songs.removeAll { $0.id == songID }
        enqueue(key(.song, songID), .delete)
    }

    public func delete(serviceID: String) {
        services.removeAll { $0.id == serviceID }
        enqueue(key(.service, serviceID), .delete)
    }

    /// Settles a conflict copy, then reads the folder again so the library shows the result.
    public func resolve(_ conflict: ConflictFile, _ choice: Resolve) {
        guard let folder else { return }
        let newID = UUID().uuidString.lowercased()
        busyOps += 1
        updateStatus()
        Task {
            let result: Result<Snapshot, any Error> = await Task.detached {
                Result {
                    try folder.resolve(kind: conflict.kind, file: conflict.file, choice: choice, newID: newID)
                    return try folder.open()
                }
            }.value
            busyOps -= 1
            switch result {
            case .success(let snapshot): adopt(snapshot)
            case .failure(let error): failure = (error as? LibraryError)?.message ?? error.localizedDescription
            }
            updateStatus()
        }
    }

    /// Waits until every queued write has been sent (or failed).
    public func flush() async {
        while (!pending.isEmpty || !inFlight.isEmpty || busyOps > 0) && failure == nil {
            try? await Task.sleep(for: .milliseconds(10))
        }
    }

    // MARK: writing

    private func key(_ kind: ItemKind, _ id: String) -> String { kind == .look ? "look" : "\(kind.rawValue):\(id)" }

    private func parse(_ key: String) -> (ItemKind, String) {
        if key == "look" { return (.look, "look") }
        let at = key.firstIndex(of: ":")!
        return (ItemKind(rawValue: String(key[..<at]))!, String(key[key.index(after: at)...]))
    }

    private static func json<T: Encodable>(_ value: T) -> String {
        let data = (try? JSONEncoder().encode(value)) ?? Data("{}".utf8)
        return ((try? JSONDecoder().decode(JSONValue.self, from: data)) ?? .object([:])).pretty()
    }

    private func enqueue(_ key: String, _ change: Pending) {
        pending[key] = change
        updateStatus()
        pump()
    }

    private func pump() {
        guard let folder else { return }
        for key in Array(pending.keys) where !inFlight.contains(key) {
            guard let change = pending.removeValue(forKey: key) else { continue }
            inFlight.insert(key)
            writeAttempts += 1
            let (kind, id) = parse(key)
            let base = hashes[key]
            let machine = machine
            Task {
                let result: Result<WriteResult, any Error> = await Task.detached {
                    Result {
                        switch change {
                        case .write(let json): try folder.write(kind: kind, id: id, json: json, base: base, machine: machine)
                        case .delete: try folder.delete(kind: kind, id: id, base: base)
                        }
                    }
                }.value
                finish(key, kind, id, change, result)
            }
        }
    }

    private func finish(_ key: String, _ kind: ItemKind, _ id: String, _ change: Pending, _ result: Result<WriteResult, any Error>) {
        inFlight.remove(key)
        switch result {
        case .success(.written(let hash)):
            failure = nil
            if hash.isEmpty { hashes[key] = nil } else { hashes[key] = hash }
        case .success(.conflict(let theirsJSON, let theirsHash, _)):
            failure = nil
            // Someone else saved first: theirs becomes the item, ours is kept as a conflict copy.
            take(kind, id, json: theirsJSON, hash: theirsHash)
            // An edit queued behind this one was made on top of a version that no longer exists. It must not
            // overwrite theirs either: it becomes a conflict copy of its own (a queued delete is dropped).
            if let queued = pending.removeValue(forKey: key), case .write(let json) = queued, let folder { saveAsConflictCopy(folder, kind, id, json) }
            if let folder { refreshConflicts(folder) }
        case .failure(let error):
            failure = (error as? LibraryError)?.message ?? error.localizedDescription
            if pending[key] == nil { pending[key] = change }
            scheduleRetry()
            updateStatus()
            return          // the retry timer resends; sending again here would loop at full speed
        }
        updateStatus()
        pump()
    }

    /// Saves a version that lost a race as a conflict copy without touching the item (a write against a hash that never matches).
    private func saveAsConflictCopy(_ folder: LibraryFolder, _ kind: ItemKind, _ id: String, _ json: String) {
        busyOps += 1
        let machine = machine
        Task {
            _ = await Task.detached { try? folder.write(kind: kind, id: id, json: json, base: "stale", machine: machine) }.value
            refreshConflicts(folder)
            busyOps -= 1
            updateStatus()
        }
    }

    private func scheduleRetry() {
        retryTask?.cancel()
        retryTask = Task { [weak self] in
            try? await Task.sleep(for: .seconds(5))
            guard !Task.isCancelled else { return }
            self?.failure = nil
            self?.updateStatus()
            self?.pump()
        }
    }

    private func refreshConflicts(_ folder: LibraryFolder) {
        busyOps += 1
        conflictsGeneration += 1
        let generation = conflictsGeneration
        Task {
            let list = await Task.detached { folder.conflicts() }.value
            // Reads can finish out of order; only the one started last may set the list (it saw the most files).
            if generation == conflictsGeneration { conflicts = list }
            busyOps -= 1
            updateStatus()
        }
    }

    // MARK: reading changes from other computers

    private func startWatching(_ f: LibraryFolder) {
        let w = FolderWatcher(folder: f)
        watcher = w
        let stream = w.start()
        watchTask = Task { [weak self] in
            for await change in stream {
                guard let self else { return }
                self.handle(change)
            }
        }
    }

    func handle(_ change: Change) {
        switch change {
        case .item(let kind, let id, let json, let hash):
            // A write of ours for this item is queued or on its way: leave it. Its answer settles who wins.
            let k = key(kind, id)
            if pending[k] != nil || inFlight.contains(k) { return }
            take(kind, id, json: json, hash: hash)
        case .conflictsChanged:
            if let folder { refreshConflicts(folder) }
        case .offline:
            offline = true
            updateStatus()
        case .online:
            offline = false
            if let folder {
                busyOps += 1
                Task {
                    let snap = try? await Task.detached { try folder.open() }.value
                    busyOps -= 1
                    if let snap { adopt(snap) }
                    updateStatus()
                }
            }
            updateStatus()
        }
    }

    /// Applies one item from the folder (`json` nil = deleted there).
    private func take(_ kind: ItemKind, _ id: String, json: String?, hash: String?) {
        beforeIncoming?(kind, id)
        guard applyIncoming(songs: &songs, services: &services, look: &look, kind: kind, id: id, json: json) else { return }
        hashes[key(kind, id)] = hash
        lastIncoming = Date()
        updateStatus()
        onIncoming?([id])
    }

    /// Takes in a fresh read of the folder: items that differ from what we hold are applied.
    private func adopt(_ snapshot: Snapshot) {
        for item in snapshot.items where hashes[key(item.kind, item.id)] != item.hash {
            take(item.kind, item.id, json: item.json, hash: item.hash)
        }
        conflicts = snapshot.conflicts
    }

    private func updateStatus() {
        if folder == nil { status = failure.map { .error($0) } ?? .closed }
        else if offline { status = .offline }
        else if let failure { status = .error(failure) }
        else if !pending.isEmpty || !inFlight.isEmpty || busyOps > 0 { status = .saving }
        else { status = .ok(lastIncoming: lastIncoming) }
    }
}
