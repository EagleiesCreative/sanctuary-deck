import Foundation

/// What another computer did to the shared folder (a port of `change_at` in shared.rs).
public enum Change: Sendable, Equatable {
    /// An item changed; `json` and `hash` are nil when it was deleted.
    case item(kind: ItemKind, id: String, json: String?, hash: String?)
    /// A conflict copy appeared or went away; re-read `LibraryFolder.conflicts()`.
    case conflictsChanged
    case online
    case offline
}

/// Watches the folder and reports other computers' changes. Our own writes (their hash is already
/// known) report nothing. File events give quick updates; a 5 s poll covers folders that deliver none
/// (some sync apps and network shares).
public final class FolderWatcher: @unchecked Sendable {
    private let folder: LibraryFolder
    private let queue = DispatchQueue(label: "stagecast.folder-watcher")
    private var continuation: AsyncStream<Change>.Continuation?
    private var sources: [DispatchSourceFileSystemObject] = []
    private var poll: DispatchSourceTimer?
    private var pending = false
    private var online = true
    /// Bumped by every start, so a finished older stream can't tear down a newer one.
    private var generation = 0
    private var lastConflicts: Set<String>

    public init(folder: LibraryFolder) {
        self.folder = folder
        lastConflicts = Set(folder.conflicts().map(\.file))
    }

    public func start() -> AsyncStream<Change> {
        AsyncStream { continuation in
            var mine = 0
            self.queue.sync {
                self.generation += 1
                mine = self.generation
                self.teardown()   // a second start replaces the first
                self.continuation = continuation
                self.watchDirectories()
                let timer = DispatchSource.makeTimerSource(queue: self.queue)
                timer.schedule(deadline: .now() + 5, repeating: 5)
                timer.setEventHandler { [weak self] in self?.check() }
                timer.resume()
                self.poll = timer
            }
            let generation = mine
            continuation.onTermination = { [weak self] _ in
                guard let watcher = self else { return }
                // Only the newest stream may tear the watcher down; an older one finishing must not.
                watcher.queue.async { if watcher.generation == generation { watcher.teardown() } }
            }
        }
    }

    public func stop() { queue.sync { teardown() } }

    deinit {
        sources.forEach { $0.cancel() }
        poll?.cancel()
        continuation?.finish()
    }

    /// Runs on the queue. Safe to call twice (finishing the stream calls it again).
    private func teardown() {
        sources.forEach { $0.cancel() }
        sources = []
        poll?.cancel()
        poll = nil
        let c = continuation
        continuation = nil
        c?.finish()
    }

    private func watchDirectories() {
        for dir in [folder.root, folder.root.appendingPathComponent("songs"), folder.root.appendingPathComponent("services")] {
            let fd = open(dir.path, O_EVTONLY)
            guard fd >= 0 else { continue }
            let source = DispatchSource.makeFileSystemObjectSource(fileDescriptor: fd, eventMask: [.write, .rename, .delete, .extend], queue: queue)
            source.setEventHandler { [weak self] in self?.scheduleCheck() }
            source.setCancelHandler { close(fd) }
            source.resume()
            sources.append(source)
        }
    }

    /// Debounced: a burst of file events becomes one check about 300 ms later.
    private func scheduleCheck() {
        if pending { return }
        pending = true
        queue.asyncAfter(deadline: .now() + 0.3) { [weak self] in
            self?.pending = false
            self?.check()
        }
    }

    private func check() {
        guard let continuation else { return }
        var isDir: ObjCBool = false
        let reachable = FileManager.default.fileExists(atPath: folder.root.path, isDirectory: &isDir) && isDir.boolValue
        if !reachable {
            if online { online = false; continuation.yield(.offline) }
            return
        }
        if !online { online = true; continuation.yield(.online) }
        for change in scanChanges() { continuation.yield(change) }
    }

    /// Compares the folder with what this computer knows.
    func scanChanges() -> [Change] { folder.exclusive { scanChangesLocked() } }

    private func scanChangesLocked() -> [Change] {
        var out: [Change] = []
        for kind in ItemKind.allCases {
            let dir = folder.kindDirectory(kind)
            let names = (try? FileManager.default.contentsOfDirectory(atPath: dir.path)) ?? []
            for name in names where !isIgnored(name) {
                let id: String
                if kind == .look {
                    guard name == lookName else { continue }
                    id = "look"
                } else {
                    id = String(name.dropLast(".json".count))
                    guard isValidID(id) else { continue }
                }
                guard let rel = try? folder.relPath(kind, id),
                      let data = try? Data(contentsOf: dir.appendingPathComponent(name)),
                      let json = String(data: data, encoding: .utf8) else { continue }
                let hash = sha256Hex(data)
                if folder.knownHash(rel) == hash || idIn(kind, json) != id { continue }
                folder.setKnown(rel, hash)
                out.append(.item(kind: kind, id: id, json: json, hash: hash))
            }
        }
        for rel in folder.knownPaths() where !FileManager.default.fileExists(atPath: folder.root.appendingPathComponent(rel).path) {
            folder.setKnown(rel, nil)
            let parts = rel.split(separator: "/").map(String.init)
            if rel == lookName { out.append(.item(kind: .look, id: "look", json: nil, hash: nil)) }
            else if parts.count == 2, let kind = ItemKind.allCases.first(where: { $0.directory == parts[0] }) {
                out.append(.item(kind: kind, id: String(parts[1].dropLast(".json".count)), json: nil, hash: nil))
            }
        }
        let names = Set(folder.conflicts().map(\.file))
        if names != lastConflicts {
            lastConflicts = names
            out.append(.conflictsChanged)
        }
        return out
    }
}
