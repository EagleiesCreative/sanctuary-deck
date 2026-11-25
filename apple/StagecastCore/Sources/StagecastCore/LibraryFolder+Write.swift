import Foundation

// Writing to the shared folder, a port of `write`, `delete`, `save_copy` and `resolve` in shared.rs.
// No lost edits: every write carries the hash of the version the edit started from. If the file on
// disk has changed since, it isn't overwritten; ours is saved as a conflict copy instead.

public enum WriteResult: Sendable, Equatable {
    /// Saved (or, for a delete, moved to the trash). `hash` is the new content hash ("" after a delete).
    case written(hash: String)
    /// Someone else changed the file first. Ours was saved as `copyFile` ("" for a refused delete);
    /// theirs is returned (nil if they deleted it).
    case conflict(theirsJSON: String?, theirsHash: String?, copyFile: String)
}

public enum Resolve: Sendable {
    /// The copy's version becomes the item.
    case useCopy
    /// The item stays as it is; the copy is removed.
    case keepItem
    /// The copy becomes a separate item (new id, "(copy)" added to its name).
    case keepBoth
}

private func pretty(_ json: String) throws -> String {
    do { return try JSONValue.parse(json).pretty() }
    catch { throw LibraryError("not valid JSON: \(error.localizedDescription)") }
}

private func nowSecs() -> Int { Int(Date().timeIntervalSince1970) }

extension LibraryFolder {
    /// The current hash and text of an item's file, nil if it can't be read.
    private func current(_ rel: String) -> (hash: String, json: String)? {
        guard let data = try? Data(contentsOf: root.appendingPathComponent(rel)), let json = String(data: data, encoding: .utf8) else { return nil }
        return (sha256Hex(data), json)
    }

    /// Saves our version beside the real file instead of overwriting someone else's change.
    private func saveCopy(_ kind: ItemKind, _ id: String, _ json: String, machine: String) throws -> String {
        let stem = kind == .look ? "look" : id
        // Two copies made in the same second must both survive, so a taken name moves on a second.
        var secs = nowSecs()
        var name = "\(stem).conflict-\(machine)-\(secs).json"
        while FileManager.default.fileExists(atPath: kindDirectory(kind).appendingPathComponent(name).path) {
            secs += 1
            name = "\(stem).conflict-\(machine)-\(secs).json"
        }
        try writeAtomic(json, to: kindDirectory(kind).appendingPathComponent(name))
        return name
    }

    /// Writes an item, unless its file changed since the version `base`.
    public func write(kind: ItemKind, id: String, json: String, base: String?, machine: String) throws -> WriteResult {
        try exclusive { try writeLocked(kind: kind, id: id, json: json, base: base, machine: machine) }
    }

    private func writeLocked(kind: ItemKind, id: String, json: String, base: String?, machine: String) throws -> WriteResult {
        let rel = try relPath(kind, id)
        let text = try pretty(json)
        if kind != .look, idIn(kind, text) != id { throw LibraryError("the item's id doesn't match its file name: \(id)") }
        try prepare()
        let now = current(rel)
        let ok: Bool
        switch (now, base) {
        case (nil, _): ok = true
        case (let n?, let b?): ok = n.hash == b
        // A file this computer has never seen: writing would overwrite someone's new item.
        case (let n?, nil): ok = knownHash(rel) == n.hash
        }
        if !ok {
            let copy = try saveCopy(kind, id, text, machine: machine)
            if let now { setKnown(rel, now.hash) }
            return .conflict(theirsJSON: now?.json, theirsHash: now?.hash, copyFile: copy)
        }
        try writeAtomic(text, to: root.appendingPathComponent(rel))
        let hash = sha256Hex(Data(text.utf8))
        setKnown(rel, hash)
        return .written(hash: hash)
    }

    /// Moves an item to the trash, unless it changed since `base` (then nothing moves).
    public func delete(kind: ItemKind, id: String, base: String?) throws -> WriteResult {
        try exclusive { try deleteLocked(kind: kind, id: id, base: base) }
    }

    private func deleteLocked(kind: ItemKind, id: String, base: String?) throws -> WriteResult {
        let rel = try relPath(kind, id)
        guard let now = current(rel) else {
            setKnown(rel, nil)
            return .written(hash: "")
        }
        if let base, base != now.hash {
            setKnown(rel, now.hash)
            return .conflict(theirsJSON: now.json, theirsHash: now.hash, copyFile: "")
        }
        let trash = root.appendingPathComponent(trashName)
        do {
            try FileManager.default.createDirectory(at: trash, withIntermediateDirectories: true)
            try FileManager.default.moveItem(at: root.appendingPathComponent(rel), to: trash.appendingPathComponent("\(kind.rawValue)-\(id)-\(nowSecs()).json"))
        } catch { throw LibraryError(error.localizedDescription) }
        setKnown(rel, nil)
        return .written(hash: "")
    }

    /// Settles a conflict copy. `newID` is used by `keepBoth` for the separate item.
    public func resolve(kind: ItemKind, file: String, choice: Resolve, newID: String?) throws {
        try exclusive { try resolveLocked(kind: kind, file: file, choice: choice, newID: newID) }
    }

    private func resolveLocked(kind: ItemKind, file: String, choice: Resolve, newID: String?) throws {
        if file.contains("/") || file.contains("\\") || isIgnored(file) { throw LibraryError("not a conflict file: \(file)") }
        let copy = kindDirectory(kind).appendingPathComponent(file)
        guard let json = try? String(contentsOf: copy, encoding: .utf8) else { throw LibraryError("could not read \(file)") }
        guard let id = idIn(kind, json) else { throw LibraryError("\(file) isn't a library item") }
        let rel = try relPath(kind, id)
        if root.appendingPathComponent(rel).standardizedFileURL == copy.standardizedFileURL { throw LibraryError("\(file) is the item itself, not a copy") }
        switch choice {
        case .keepItem: break
        case .useCopy:
            let text = try pretty(json)
            try writeAtomic(text, to: root.appendingPathComponent(rel))
            setKnown(rel, sha256Hex(Data(text.utf8)))
        case .keepBoth:
            if kind == .look { throw LibraryError("the look can't be kept twice; choose one") }
            guard let newID, isValidID(newID) else { throw LibraryError("a new id is needed") }
            guard case .object(var o) = try JSONValue.parse(json) else { throw LibraryError("\(file) isn't a library item") }
            o["id"] = .string(newID)
            let field = kind == .song ? "title" : "name"
            var name = ""
            if case .string(let s)? = o[field] { name = s }
            o[field] = .string("\(name) (copy)")
            let text = JSONValue.object(o).pretty()
            let newRel = try relPath(kind, newID)
            try writeAtomic(text, to: root.appendingPathComponent(newRel))
            setKnown(newRel, sha256Hex(Data(text.utf8)))
        }
        do { try FileManager.default.removeItem(at: copy) } catch { throw LibraryError(error.localizedDescription) }
    }
}
