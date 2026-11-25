import SwiftUI

struct MainView: View {
    @Environment(AppModel.self) private var app

    var body: some View {
        Group {
            if app.needsFolder {
                FirstRunView()
            } else {
                VStack(spacing: 0) {
                    HSplitView {
                        VSplitView {
                            SongListView().frame(minHeight: 140)
                            PlaylistView().frame(minHeight: 200)
                        }
                        .frame(minWidth: 240, idealWidth: 290, maxWidth: 380)
                        ShowView().frame(minWidth: 460)
                    }
                    Divider()
                    StatusLine()
                }
            }
        }
        .frame(minWidth: 820, minHeight: 520)
        .task { await app.start() }
    }
}
