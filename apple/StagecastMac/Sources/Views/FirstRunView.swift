import SwiftUI

struct FirstRunView: View {
    @Environment(AppModel.self) private var app

    var body: some View {
        VStack(spacing: 10) {
            Image(systemName: "folder.badge.gearshape").font(.system(size: 34)).foregroundStyle(.secondary)
            Text("Choose your Stagecast library").font(.headline)
            Text("A library is a folder of songs and services. Pick the shared folder your team uses, or make a new one.")
                .font(.callout).foregroundStyle(.secondary).multilineTextAlignment(.center).frame(maxWidth: 360)
            HStack {
                Button("Choose folder…") { app.chooseLibraryFolder() }
                Button("Create new library…") { app.createLibraryFolder() }
            }
            .controlSize(.small)
            if let error = app.lastError { Text(error).font(.caption).foregroundStyle(.red) }
        }
        .padding(30)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
}
