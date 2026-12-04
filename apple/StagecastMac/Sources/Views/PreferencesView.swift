import AppKit
import StagecastCore
import SwiftUI

extension TransitionKind {
    /// "push-left" → "Push left".
    var title: String {
        let words = rawValue.replacingOccurrences(of: "-", with: " ")
        return words.prefix(1).uppercased() + words.dropFirst()
    }
}

enum DisplayChoice {
    struct Option: Identifiable { var id: Int?; var title: String }

    static func title(_ d: DisplayInfo) -> String { "\(d.name) · \(d.width)×\(d.height)\(d.isPrimary ? " (main)" : "")" }

    /// "None" (id nil) then every connected display.
    static func options(displays: [DisplayInfo]) -> [Option] {
        [Option(id: nil, title: "None")] + displays.map { Option(id: $0.id, title: title($0)) }
    }

    /// The saved display if it is still connected, else nil (shown as None).
    static func selection(for id: Int?, displays: [DisplayInfo]) -> Int? { displays.contains { $0.id == id } ? id : nil }
}

struct PreferencesView: View {
    let model: AppModel
    let outputs: OutputManager

    var body: some View {
        TabView {
            DisplaysPane(model: model, outputs: outputs).tabItem { Label("Displays", systemImage: "display") }
            TransitionsPane(model: model).tabItem { Label("Transitions", systemImage: "rectangle.on.rectangle") }
            LibraryPane(model: model).tabItem { Label("Library", systemImage: "folder") }
        }
        .controlSize(.small)
        .frame(width: 460, height: 330)
    }
}

private struct DisplaysPane: View {
    let model: AppModel
    let outputs: OutputManager
    @State private var displays = DisplayInfo.current()
    @State private var assignment: [OutputRole: Int] = [:]
    @State private var windowed: Set<OutputRole> = []
    @State private var layout = StageLayout.lyricsNext

    var body: some View {
        Form {
            ForEach(OutputRole.allCases, id: \.self) { role in
                Picker(role.title, selection: binding(role)) {
                    ForEach(DisplayChoice.options(displays: displays)) { Text($0.title).tag($0.id) }
                }
                Toggle("Show \(role.title) as a window", isOn: Binding(
                    get: { windowed.contains(role) },
                    set: { on in if on { windowed.insert(role) } else { windowed.remove(role) }; save() }))
                .padding(.leading, 18)
            }
            Text("An output on the main display is always a window, so it can’t cover this one. Press Esc in an output window to close it.")
                .font(.caption).foregroundStyle(.secondary)
            Divider()
            Picker("Stage layout", selection: Binding(get: { layout }, set: { layout = $0; save() })) {
                ForEach(StageLayout.allCases) { Text($0.name).tag($0) }
            }
        }
        .padding(16)
        .onAppear(perform: load)
        .onReceive(NotificationCenter.default.publisher(for: NSApplication.didChangeScreenParametersNotification)) { _ in displays = DisplayInfo.current() }
    }

    private func binding(_ role: OutputRole) -> Binding<Int?> {
        Binding(get: { DisplayChoice.selection(for: assignment[role], displays: displays) },
                set: { id in assignment[role] = id; save() })
    }

    private func load() {
        displays = DisplayInfo.current()
        assignment = model.prefs.outputAssignment ?? OutputPlan.defaultAssignment(displays: displays)
        windowed = model.prefs.windowedOutputs
        layout = model.prefs.stageLayout
    }

    private func save() {
        model.prefs.outputAssignment = assignment.filter { _ in true }
        model.prefs.windowedOutputs = windowed
        model.prefs.stageLayout = layout
        outputs.prefs = model.prefs
        outputs.apply()
    }
}

private struct TransitionsPane: View {
    let model: AppModel
    @State private var kind = TransitionKind.fade
    @State private var seconds = 0.5

    var body: some View {
        Form {
            Picker("Slides change with", selection: Binding(get: { kind }, set: { kind = $0; model.prefs.transitionKind = $0 })) {
                ForEach(TransitionKind.allCases, id: \.self) { Text($0.title).tag($0) }
            }
            HStack {
                Slider(value: Binding(get: { seconds }, set: { seconds = $0; model.prefs.transitionMs = Int(($0 * 1000).rounded()) }), in: 0...10, step: 0.1)
                Text(String(format: "%.1f s", seconds)).monospacedDigit().frame(width: 44, alignment: .trailing)
            }
            Text("Audience screens fade between slides; other kinds are saved and applied in a later update. 0 s cuts.")
                .font(.caption).foregroundStyle(.secondary)
        }
        .padding(16)
        .onAppear { kind = model.prefs.transitionKind; seconds = Double(model.prefs.transitionMs) / 1000 }
    }
}

private struct LibraryPane: View {
    let model: AppModel

    var body: some View {
        Form {
            LabeledContent("Library folder") {
                Text(model.library.folderURL?.path ?? "None").textSelection(.enabled).lineLimit(2).truncationMode(.middle)
            }
            Button("Change folder…") { model.chooseLibraryFolder() }
            Text("Songs and services live in this folder. Point every computer at the same shared folder (Google Drive, Dropbox) to share them.")
                .font(.caption).foregroundStyle(.secondary)
        }
        .padding(16)
    }
}
