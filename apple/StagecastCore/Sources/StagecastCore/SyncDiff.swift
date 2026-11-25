import Foundation

/// Puts one item that arrived from the shared folder into the library (`json` nil = it was deleted
/// there). Returns false when the file isn't usable, and then leaves the library alone. A port of
/// `applyIncoming` in src/shared/sync-diff.ts.
@discardableResult
public func applyIncoming(songs: inout [Song], services: inout [Service], look: inout LibraryLook,
                          kind: ItemKind, id: String, json: String?) -> Bool {
    let data = json.map { Data($0.utf8) }
    if json != nil, (try? JSONValue.parse(json!)) == nil { return false }
    switch kind {
    case .song:
        let at = songs.firstIndex { $0.id == id }
        guard let data else {
            if let at { songs.remove(at: at) }
            return true
        }
        guard let song = try? JSONDecoder().decode(Song.self, from: data), song.id == id else { return false }
        if let at { songs[at] = song } else { songs.append(song) }
        return true
    case .service:
        let at = services.firstIndex { $0.id == id }
        guard let data else {
            if let at { services.remove(at: at) }
            return true
        }
        guard let service = try? JSONDecoder().decode(Service.self, from: data), service.id == id else { return false }
        if let at { services[at] = service } else { services.append(service) }
        return true
    case .look:
        guard let data else { return true }   // the look can't be deleted; keep ours
        guard let decoded = try? JSONDecoder().decode(LibraryLook.self, from: data) else { return false }
        look = decoded
        return true
    }
}

/// Who made a conflict copy and when, for the conflicts list: a copy is named `<id>.conflict-<machine>-<secs>.json`.
public func describeCopy(file: String, modifiedSecs: Int) -> (machine: String?, at: Date) {
    if let m = file.range(of: #"\.conflict-(.+)-(\d{9,})\.json$"#, options: .regularExpression) {
        let parts = file[m].dropFirst(".conflict-".count).dropLast(".json".count)
        if let dash = parts.lastIndex(of: "-"), let secs = Double(parts[parts.index(after: dash)...]) {
            return (String(parts[..<dash]), Date(timeIntervalSince1970: secs))
        }
    }
    return (nil, Date(timeIntervalSince1970: Double(modifiedSecs)))
}
