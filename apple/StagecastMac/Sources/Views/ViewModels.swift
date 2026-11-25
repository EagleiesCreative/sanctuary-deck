import Foundation
import StagecastCore

extension Song: @retroactive Identifiable {}
extension PlaylistItem: @retroactive Identifiable {}
extension Service: @retroactive Identifiable {}

/// The song list: songs only (not scripture or media items), matching the search on title, author or
/// lyrics, sorted by title.
enum SongFilter {
    static func filter(_ songs: [Song], query: String) -> [Song] {
        let q = query.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        return songs
            .filter { $0.kind == nil || $0.kind == "song" }
            .filter { q.isEmpty || $0.title.lowercased().contains(q) || $0.author.lowercased().contains(q) || $0.slides.contains { $0.text.lowercased().contains(q) } }
            .sorted { $0.title.localizedCompare($1.title) == .orderedAscending }
    }
}

/// One slide card in the Show view.
struct ShowCard: Identifiable, Equatable {
    var id: Int { number - 1 }
    var number: Int
    var label: String
    var text: String
    var isLive: Bool
}

enum ShowCards {
    /// The slides of an entry (`item` is its playlist index); the live one is marked, but only when the
    /// live item really is in the playlist these cards belong to (`liveHere`).
    static func cards(for song: Song?, item: Int, show: ShowState, liveHere: Bool) -> [ShowCard] {
        guard let song else { return [] }
        return song.slides.enumerated().map { i, slide in
            ShowCard(number: i + 1, label: slide.label, text: slide.text, isLive: liveHere && show.item == item && show.slide == i)
        }
    }
}

struct ConflictRow: Identifiable {
    var id: String { "\(file.kind.rawValue)/\(file.file)" }
    var file: ConflictFile
    var title: String
    var detail: String
}

enum ConflictRows {
    static func rows(_ files: [ConflictFile], songs: [Song], services: [Service]) -> [ConflictRow] {
        files.map { f in
            let title: String
            switch f.kind {
            case .song: title = songs.first { $0.id == f.id }?.title ?? "(deleted song)"
            case .service: title = services.first { $0.id == f.id }?.name ?? "(deleted service)"
            case .look: title = "Look and presets"
            }
            let d = describeCopy(file: f.file, modifiedSecs: f.modifiedSecs)
            let when = d.at.formatted(date: .abbreviated, time: .shortened)
            return ConflictRow(file: f, title: title, detail: d.machine.map { "Saved on \($0) · \(when)" } ?? "Copy saved \(when)")
        }
    }
}

enum StatusText {
    static func text(_ status: LibraryStore.Status) -> String {
        switch status {
        case .closed: "No library open"
        case .ok(let last):
            last.map { "Shared · up to date · last update \($0.formatted(.dateTime.hour().minute()))" } ?? "Shared · up to date"
        case .saving: "Shared · saving…"
        case .offline: "Shared · folder offline"
        case .error(let message): "Shared folder: \(message)"
        }
    }

    static func isWarning(_ status: LibraryStore.Status) -> Bool {
        switch status {
        case .offline, .error: true
        default: false
        }
    }
}
