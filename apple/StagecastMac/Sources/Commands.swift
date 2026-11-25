import AppKit
import StagecastCore
import SwiftUI

// MARK: keys

/// A key as the operator presses it, reduced to the ones Stagecast uses.
enum PressedKey: Equatable {
    case right, left, space, pageDown, pageUp, escape
    case character(String)

    static func from(keyCode: UInt16, characters: String?) -> PressedKey? {
        switch keyCode {
        case 124: return .right
        case 123: return .left
        case 49: return .space
        case 121: return .pageDown
        case 116: return .pageUp
        case 53: return .escape
        default: return characters.flatMap { $0.isEmpty ? nil : .character($0) }
        }
    }
}

/// What a key does to the show.
enum KeyAction: Equatable {
    case next, prev, blackout, clearText, clearSlide

    /// Command, Option and Control combinations are never shortcuts (they belong to menus and the system).
    /// Clearing the slide needs Shift+Esc: a plain Esc is pressed by reflex (to dismiss something) and must not blank the screen.
    static func from(_ key: PressedKey, modifiers: NSEvent.ModifierFlags = []) -> KeyAction? {
        if !modifiers.intersection([.command, .option, .control]).isEmpty { return nil }
        switch key {
        case .right, .space, .pageDown: return .next
        case .left, .pageUp: return .prev
        case .escape: return modifiers.contains(.shift) ? .clearSlide : nil
        case .character(let c):
            switch c.lowercased() {
            case "b": return .blackout
            case "c": return .clearText
            default: return nil
            }
        }
    }
}

enum ShortcutGate {
    /// Keys run the show only in the operator window and never while someone is typing in a field.
    static func allows(isTextInput: Bool, isOperatorWindow: Bool) -> Bool { !isTextInput && isOperatorWindow }
}

extension AppModel {
    func perform(_ action: KeyAction) {
        switch action {
        case .next: next()
        case .prev: prev()
        case .blackout: toggleBlackout()
        case .clearText: toggleClear()
        case .clearSlide: clearSlide()
        }
    }
}

/// Listens for the show keys in the operator window (a local monitor, so typing in a field is never stolen).
@MainActor
final class OperatorKeys {
    private var monitor: Any?

    func install(model: AppModel) {
        guard monitor == nil else { return }
        monitor = NSEvent.addLocalMonitorForEvents(matching: .keyDown) { [weak model] event in
            guard let model else { return event }
            let window = NSApp.keyWindow
            let typing = window?.firstResponder is NSTextView || window?.firstResponder is NSTextField
            let isOperator = window != nil && !(window is OutputWindow) && window?.styleMask.contains(.titled) == true && window?.title == "Stagecast"
            guard ShortcutGate.allows(isTextInput: typing, isOperatorWindow: isOperator),
                  let key = PressedKey.from(keyCode: event.keyCode, characters: event.charactersIgnoringModifiers),
                  let action = KeyAction.from(key, modifiers: event.modifierFlags) else { return event }
            MainActor.assumeIsolated { model.perform(action) }
            return nil
        }
    }

    func remove() {
        if let monitor { NSEvent.removeMonitor(monitor) }
        monitor = nil
    }
}

// MARK: menus

struct ShowCommands: Commands {
    let model: AppModel
    let outputs: OutputManager
    @Environment(\.openWindow) private var openWindow

    var body: some Commands {
        CommandMenu("Show") {
            Button("Next") { model.next() }
            Button("Previous") { model.prev() }
            Divider()
            Button("Blackout") { model.toggleBlackout() }
            Button("Hide Text") { model.toggleClear() }
            Button("Clear Slide") { model.clearSlide() }
            Divider()
            Button("Show Outputs") { outputs.showOutputs() }
            Button("Hide Outputs") { outputs.hideOutputs() }
        }
        CommandGroup(replacing: .help) {
            Button("Keyboard Shortcuts") { openWindow(id: "keys") }.keyboardShortcut("/", modifiers: .command)
        }
    }
}

struct KeysHelpView: View {
    private let rows: [(String, String)] = [
        ("→  Space  Page Down", "Next slide"), ("←  Page Up", "Previous slide"), ("B", "Blackout on or off"),
        ("C", "Hide or show the text"), ("Shift+Esc", "Clear the slide"), ("Double-click a song", "Add it to the playlist"),
    ]
    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("Keyboard shortcuts").font(.headline)
            ForEach(rows, id: \.0) { key, what in
                HStack { Text(key).font(.system(.callout, design: .monospaced)).frame(width: 170, alignment: .leading); Text(what).font(.callout) }
            }
            Text("Keys work in the main window, not while you are typing in a field.").font(.caption).foregroundStyle(.secondary)
        }
        .padding(18).frame(width: 420)
    }
}
