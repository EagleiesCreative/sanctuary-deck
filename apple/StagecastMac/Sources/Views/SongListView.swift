import StagecastCore
import SwiftUI

struct SongListView: View {
    @Environment(AppModel.self) private var app
    @State private var query = ""

    var body: some View {
        let songs = SongFilter.filter(app.library.songs, query: query)
        VStack(spacing: 0) {
            HStack(spacing: 6) {
                Image(systemName: "magnifyingglass").foregroundStyle(.secondary)
                TextField("Search songs", text: $query).textFieldStyle(.plain)
                Text("\(songs.count)").font(.caption).foregroundStyle(.secondary)
            }
            .padding(.horizontal, 8).padding(.vertical, 6)
            Divider()
            List(songs) { song in
                VStack(alignment: .leading, spacing: 1) {
                    Text(song.title).lineLimit(1)
                    Text("\(song.slides.count) slide\(song.slides.count == 1 ? "" : "s")\(song.author.isEmpty ? "" : " · \(song.author)")")
                        .font(.caption).foregroundStyle(.secondary).lineLimit(1)
                }
                .contentShape(Rectangle())
                .onTapGesture(count: 2) { app.addToPlaylist(songID: song.id) }
                .contextMenu { Button("Add to Playlist") { app.addToPlaylist(songID: song.id) } }
                .help("Double-click to add to the playlist")
            }
            .listStyle(.plain)
            .overlay { if songs.isEmpty { Text(query.isEmpty ? "No songs yet." : "No matching songs.").font(.callout).foregroundStyle(.secondary) } }
        }
    }
}
