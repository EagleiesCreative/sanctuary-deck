import AppKit
import StagecastCore
import SwiftUI

struct PlaylistView: View {
    @Environment(AppModel.self) private var app
    @State private var renaming: String?
    @State private var renameText = ""
    @State private var newServiceOpen = false

    var body: some View {
        VStack(spacing: 0) {
            HStack {
                serviceMenu
                Spacer()
                Button { app.addSection() } label: { Image(systemName: "text.badge.plus") }
                    .buttonStyle(.borderless).help("Add a section")
            }
            .padding(.horizontal, 8).padding(.vertical, 5)
            Divider()
            List {
                ForEach(Array(app.shownItems.enumerated()), id: \.element.id) { i, item in row(i, item) }
                    .onMove { from, to in if let f = from.first { app.moveItem(from: f, insertingAt: to) } }
            }
            .listStyle(.plain)
            .overlay { if app.shownItems.isEmpty { Text("Add songs from the list above.").font(.callout).foregroundStyle(.secondary) } }
        }
        .sheet(isPresented: $newServiceOpen) { NewServiceSheet() }
    }

    private var serviceMenu: some View {
        Menu {
            ForEach(sortedServices(app.library.services)) { s in
                Button("\(s.name)\(s.date.map { " · \($0)" } ?? "")") { app.selectService(s.id) }
            }
            if !app.library.services.isEmpty { Divider() }
            Button("New Service…") { newServiceOpen = true }
        } label: {
            Text(app.library.services.first { $0.id == app.shownServiceID }?.name ?? "No service")
        }
        .menuStyle(.borderlessButton).fixedSize()
    }

    private var isLiveHere: Bool { app.ctx.liveOnShown(app.show) }

    @ViewBuilder private func row(_ i: Int, _ item: PlaylistItem) -> some View {
        let selected = app.show.selected == i
        Group {
            if let header = item.header {
                HStack(spacing: 6) {
                    RoundedRectangle(cornerRadius: 2).fill(Color(nsColor: NSColor(hex: header.color) ?? .gray)).frame(width: 4, height: 14)
                    if renaming == item.id {
                        TextField("Section", text: $renameText).textFieldStyle(.roundedBorder).controlSize(.small)
                            .onSubmit { app.renameSection(i, to: renameText); renaming = nil }
                    } else {
                        Text(header.title).font(.caption.weight(.semibold)).textCase(.uppercase).foregroundStyle(.secondary)
                    }
                    Spacer()
                }
            } else {
                HStack(spacing: 6) {
                    Circle().fill(app.show.item == i && isLiveHere ? Color.red : .clear).frame(width: 7, height: 7)
                    Text(app.ctx.song(item.songId)?.title ?? "(missing song)").lineLimit(1)
                    Spacer()
                    Text("\(app.ctx.song(item.songId)?.slides.count ?? 0)").font(.caption).foregroundStyle(.secondary)
                }
            }
        }
        .padding(.vertical, 1)
        .contentShape(Rectangle())
        .listRowBackground(selected ? Color.accentColor.opacity(0.18) : Color.clear)
        .onTapGesture(count: 2) { if item.header != nil { startRename(i, item) } else { app.goLive(item: i, slide: 0) } }
        .onTapGesture { app.select(item: i) }
        .contextMenu {
            if item.header == nil { Button("Go Live") { app.goLive(item: i, slide: 0) } }
            if item.header != nil { Button("Rename") { startRename(i, item) } }
            Button("Move Up") { app.moveItem(i, to: i - 1) }.disabled(i == 0)
            Button("Move Down") { app.moveItem(i, to: i + 1) }.disabled(i == app.shownItems.count - 1)
            Divider()
            Button("Remove", role: .destructive) { remove(i, item) }
        }
    }

    private func startRename(_ i: Int, _ item: PlaylistItem) {
        renameText = item.header?.title ?? ""
        renaming = item.id
    }

    /// Asks first while something is on air, so a mis-click can't derail a service.
    private func remove(_ i: Int, _ item: PlaylistItem) {
        if app.show.item >= 0, isLiveHere {
            let alert = NSAlert()
            alert.messageText = "Remove “\(item.header?.title ?? app.ctx.song(item.songId)?.title ?? "this item")” from the playlist?"
            alert.alertStyle = .warning
            alert.addButton(withTitle: "Remove")
            alert.addButton(withTitle: "Cancel")
            guard alert.runModal() == .alertFirstButtonReturn else { return }
        }
        app.removeItem(i)
    }
}

struct NewServiceSheet: View {
    @Environment(AppModel.self) private var app
    @Environment(\.dismiss) private var dismiss
    @State private var name = "Service"
    @State private var date = Date()

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("New service").font(.headline)
            TextField("Name", text: $name)
            DatePicker("Date", selection: $date, displayedComponents: .date)
            HStack {
                Spacer()
                Button("Cancel") { dismiss() }.keyboardShortcut(.cancelAction)
                Button("Create") {
                    app.newService(name: name.trimmingCharacters(in: .whitespaces).isEmpty ? "Service" : name, date: isoDay(date))
                    dismiss()
                }
                .keyboardShortcut(.defaultAction)
            }
        }
        .controlSize(.small)
        .padding(16).frame(width: 300)
        .onAppear { if let d = ISO8601DateFormatter().date(from: nextSunday(from: Date()) + "T12:00:00Z") { date = d } }
    }
}
