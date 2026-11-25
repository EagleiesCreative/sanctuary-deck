import StagecastCore
import SwiftUI

struct StatusLine: View {
    @Environment(AppModel.self) private var app
    @State private var showConflicts = false

    var body: some View {
        let status = app.library.status
        HStack(spacing: 10) {
            Text(StatusText.text(status)).foregroundStyle(StatusText.isWarning(status) ? Color.orange : .secondary)
                .help(app.library.folderURL?.path ?? "")
            if let error = app.lastError { Text(error).foregroundStyle(Color.orange).lineLimit(1).help(error) }
            if !app.library.conflicts.isEmpty {
                Button("\(app.library.conflicts.count) conflict\(app.library.conflicts.count == 1 ? "" : "s") ›") { showConflicts = true }
                    .buttonStyle(.link).foregroundStyle(.orange)
            }
            Spacer()
        }
        .font(.caption)
        .padding(.horizontal, 10).padding(.vertical, 4)
        .sheet(isPresented: $showConflicts) { ConflictsView() }
    }
}

struct ConflictsView: View {
    @Environment(AppModel.self) private var app
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        let rows = ConflictRows.rows(app.library.conflicts, songs: app.library.songs, services: app.library.services)
        VStack(alignment: .leading, spacing: 10) {
            Text("Changed on two computers").font(.headline)
            Text("Two people saved the same item. Pick which version to keep.").font(.callout).foregroundStyle(.secondary)
            List(rows) { row in
                VStack(alignment: .leading, spacing: 4) {
                    Text(row.title)
                    Text(row.detail).font(.caption).foregroundStyle(.secondary)
                    HStack {
                        Button("Use the copy") { app.library.resolve(row.file, .useCopy) }
                        Button("Keep mine") { app.library.resolve(row.file, .keepItem) }
                        if row.file.kind != .look { Button("Keep both") { app.library.resolve(row.file, .keepBoth) } }
                    }
                    .controlSize(.small)
                }
                .padding(.vertical, 3)
            }
            .frame(minHeight: 160)
            HStack { Spacer(); Button("Done") { dismiss() }.keyboardShortcut(.defaultAction).controlSize(.small) }
        }
        .padding(16).frame(width: 420, height: 340)
        .onChange(of: app.library.conflicts.isEmpty) { _, empty in if empty { dismiss() } }
    }
}
