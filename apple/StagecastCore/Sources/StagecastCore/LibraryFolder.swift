import CryptoKit
import Foundation

// The shared library folder (format 1), a port of src-tauri/src/shared.rs.
//
//   stagecast-library.json     {"format": 1}
//   songs/<id>.json            one presentation
//   services/<id>.json         one running order
//   look.json                  {"theme", "presets"}
//   trash/<kind>-<id>-<secs>.json
//
// Only `<id>.json` is an item's real file. Any other JSON file next to it that names the same id is a
// conflict copy, whoever made it.

public let libraryFormat = 1
let markerName = "stagecast-library.json"
let lookName = "look.json"
let trashName = "trash"

public enum ItemKind: String, Sendable, CaseIterable, Comparable {
    case song, service, look
    var directory: String? {
        switch self {
        case .song: "songs"
        case .service: "services"
        case .look: nil
        }
    }
    private var order: Int { self == .song ? 0 : self == .service ? 1 : 2 }
    public static func < (a: ItemKind, b: ItemKind) -> Bool { a.order < b.order }
}

public struct LibraryError: Error, Sendable, CustomStringConvertible {
    public let message: String
    public var description: String { message }
    init(_ message: String) { self.message = message }
}

/// Ids become file names, so only plain ones are allowed (no path tricks from a crafted file).
public func isValidID(_ id: String) -> Bool {
    (1...64).contains(id.utf8.count) && id.unicodeScalars.allSatisfy { ($0.isASCII && ($0.properties.isAlphabetic || ("0"..."9").contains($0))) || $0 == "-" }
}

/// This computer's name, made safe for a file name: other characters become `-`, 24 at most.
public func machineName(from raw: String) -> String {
    let clean = String(raw.trimmingCharacters(in: .whitespacesAndNewlines).unicodeScalars.map { $0.isASCII && ($0.properties.isAlphabetic || ("0"..."9").contains($0)) ? Character($0) : "-" }.prefix(24))
    return clean.trimmingCharacters(in: CharacterSet(charactersIn: "-")).isEmpty ? "computer" : clean
}

public func sha256Hex(_ data: Data) -> String {
    SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
}

public struct ItemFile: Sendable, Equatable {
    public let kind: ItemKind
    public let id: String
    public let json: String
    public let hash: String
}

public struct ConflictFile: Sendable, Equatable {
    public let kind: ItemKind
    public let id: String
    /// File name inside the kind's folder (or the library folder for the look).
    public let file: String
    public let json: String
    public let modifiedSecs: Int

    public init(kind: ItemKind, id: String, file: String, json: String, modifiedSecs: Int) {
        self.kind = kind; self.id = id; self.file = file; self.json = json; self.modifiedSecs = modifiedSecs
    }
}

public struct Snapshot: Sendable, Equatable {
    public var items: [ItemFile] = []
    public var conflicts: [ConflictFile] = []
}

/// Files a sync app or the OS leaves around that are never library items.
func isIgnored(_ name: String) -> Bool {
    name.hasPrefix(".") || name.hasPrefix("~$") || name.hasSuffix(".tmp") || name.lowercased() == "desktop.ini" || !name.hasSuffix(".json")
}

/// The id a file says it holds (the look has none and is always "look").
func idIn(_ kind: ItemKind, _ json: String) -> String? {
    // A half-downloaded file doesn't parse; skip it (the look too, which has no id of its own).
    guard case .object(let o)? = try? JSONValue.parse(json) else { return nil }
    if kind == .look { return "look" }
    guard case .string(let id)? = o["id"], isValidID(id) else { return nil }
    return id
}

public final class LibraryFolder: @unchecked Sendable {
    public let root: URL
    private let lock = NSLock()
    /// Held for the whole of every write, delete, resolve, open and watcher scan, so a scan never sees
    /// our own file before its hash is recorded (the Rust app holds one mutex the same way).
    private let operationLock = NSRecursiveLock()
    /// Content hash of each file by path relative to the folder, as this computer last read or wrote it.
    private var hashes: [String: String] = [:]

    public init(root: URL) { self.root = root }

    func exclusive<T>(_ body: () throws -> T) rethrows -> T {
        operationLock.lock()
        defer { operationLock.unlock() }
        return try body()
    }

    func knownHash(_ rel: String) -> String? { lock.withLock { hashes[rel] } }
    func setKnown(_ rel: String, _ hash: String?) { lock.withLock { hashes[rel] = hash } }
    func clearKnown() { lock.withLock { hashes.removeAll() } }
    func knownPaths() -> [String] { lock.withLock { Array(hashes.keys) } }

    func relPath(_ kind: ItemKind, _ id: String) throws -> String {
        guard let dir = kind.directory else { return lookName }
        guard isValidID(id) else { throw LibraryError("not a valid item id: \(id)") }
        return "\(dir)/\(id).json"
    }

    func kindDirectory(_ kind: ItemKind) -> URL {
        kind.directory.map { root.appendingPathComponent($0) } ?? root
    }

    /// Creates the folder layout if it's new; refuses a library from a newer Stagecast.
    func prepare() throws {
        var isDir: ObjCBool = false
        guard FileManager.default.fileExists(atPath: root.path, isDirectory: &isDir), isDir.boolValue else {
            throw LibraryError("the shared folder isn't available: \(root.path)")
        }
        let marker = root.appendingPathComponent(markerName)
        if let text = try? String(contentsOf: marker, encoding: .utf8) {
            var format = libraryFormat
            // Only a whole, non-negative number counts (like `as_u64` in Rust); anything else is read as format 1.
            if case .object(let o)? = try? JSONValue.parse(text), case .number(let n)? = o["format"], let whole = Int(exactly: n), whole >= 0 { format = whole }
            if format > libraryFormat {
                throw LibraryError("this folder has a library from a newer Stagecast (format \(format)); update Stagecast to use it")
            }
        } else {
            try writeAtomic("{\n  \"format\": \(libraryFormat)\n}", to: marker)
        }
        for dir in ["songs", "services", trashName] {
            do { try FileManager.default.createDirectory(at: root.appendingPathComponent(dir), withIntermediateDirectories: true) }
            catch { throw LibraryError(error.localizedDescription) }
        }
    }

    /// Foundation's atomic write goes through a temporary file in the same folder, then renames it.
    func writeAtomic(_ text: String, to url: URL) throws {
        do { try text.write(to: url, atomically: true, encoding: .utf8) }
        catch { throw LibraryError("could not write \(url.lastPathComponent): \(error.localizedDescription)") }
    }

    private func scan(_ kind: ItemKind, into snap: inout Snapshot, remember: Bool) {
        let dir = kindDirectory(kind)
        let names = ((try? FileManager.default.contentsOfDirectory(atPath: dir.path)) ?? [])
            .filter { kind != .look || ($0.hasPrefix("look") && $0 != markerName) }
        for name in names where !isIgnored(name) {
            let url = dir.appendingPathComponent(name)
            // A file a sync app is still downloading may not read yet; the watcher brings it back.
            guard let data = try? Data(contentsOf: url), let json = String(data: data, encoding: .utf8),
                  let id = idIn(kind, json) else { continue }
            let real = kind == .look ? name == lookName : name == "\(id).json"
            if real {
                let hash = sha256Hex(data)
                if remember, let rel = try? relPath(kind, id) { setKnown(rel, hash) }
                snap.items.append(ItemFile(kind: kind, id: id, json: json, hash: hash))
            } else {
                let modified = ((try? FileManager.default.attributesOfItem(atPath: url.path)[.modificationDate]) as? Date)?.timeIntervalSince1970 ?? 0
                snap.conflicts.append(ConflictFile(kind: kind, id: id, file: name, json: json, modifiedSecs: Int(modified)))
            }
        }
    }

    /// Opens the folder: sets it up if it's empty, then reads every item and conflict copy.
    public func open() throws -> Snapshot { try exclusive { try openLocked() } }

    private func openLocked() throws -> Snapshot {
        try prepare()
        clearKnown()
        var snap = Snapshot()
        for kind in ItemKind.allCases { scan(kind, into: &snap, remember: true) }
        snap.items.sort { ($0.kind, $0.id) < ($1.kind, $1.id) }
        snap.conflicts.sort { ($0.kind, $0.file) < ($1.kind, $1.file) }
        return snap
    }

    /// Conflict copies only (after a change).
    public func conflicts() -> [ConflictFile] {
        var snap = Snapshot()
        for kind in ItemKind.allCases { scan(kind, into: &snap, remember: false) }
        return snap.conflicts.sorted { ($0.kind, $0.file) < ($1.kind, $1.file) }
    }
}
