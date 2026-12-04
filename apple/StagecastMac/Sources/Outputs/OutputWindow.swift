import AppKit
import StagecastCore
import SwiftUI

/// What every output window draws; windows watch it, so one `update` redraws them all.
@MainActor @Observable
final class OutputState {
    var frame = Frame.empty
    var layout = StageLayout.lyricsNext
}

struct OutputRootView: View {
    let role: OutputRole
    let state: OutputState

    var body: some View {
        switch role {
        case .audience: AudienceOutput(state: state)
        case .stage:
            TimelineView(.periodic(from: .now, by: 1)) { context in
                StageView(frame: state.frame, layout: state.layout, now: context.date)
            }
        }
    }
}

/// The Audience picture. Slides, backgrounds and blackout fade into each other (a cut when the
/// transition is "cut" or 0 s); the other transition kinds are applied by a later plan.
struct AudienceOutput: View {
    let state: OutputState

    var body: some View {
        let f = state.frame
        let key = "\(f.text)|\(f.footer)|\(f.bg)|\(f.blackout)|\(f.clearText)|\(f.songTitle)"
        let fades = f.transition != .cut && f.transitionMs > 0
        ZStack {
            Color.black
            SlideView(frame: f).id(key).transition(.opacity)
        }
        .animation(fades ? .easeInOut(duration: Double(f.transitionMs) / 1000) : nil, value: key)
    }
}

final class OutputWindow: NSWindow {
    var onEscape: (() -> Void)?
    override var canBecomeKey: Bool { true }
    override var canBecomeMain: Bool { true }
    override func cancelOperation(_ sender: Any?) { onEscape?() }   // Esc closes an output: the way out if it covers a screen

    @MainActor convenience init(role: OutputRole, state: OutputState, planned: PlannedWindow, screen: NSScreen) {
        let frame = planned.fullscreen ? screen.frame : Self.windowFrame(role: role, on: screen)
        self.init(contentRect: frame,
                  styleMask: planned.fullscreen ? [.borderless] : [.titled, .closable, .miniaturizable, .resizable],
                  backing: .buffered, defer: false, screen: screen)
        isReleasedWhenClosed = false
        contentView = NSHostingView(rootView: OutputRootView(role: role, state: state))
        if planned.fullscreen {
            level = .statusBar
            collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]
            hasShadow = false
            setFrame(screen.frame, display: true)
        } else {
            title = "Stagecast — \(role.title)"
            contentAspectRatio = NSSize(width: 16, height: 9)
        }
    }

    @MainActor private static func windowFrame(role: OutputRole, on screen: NSScreen) -> NSRect {
        let area = screen.visibleFrame
        let offset = CGFloat(OutputRole.allCases.firstIndex(of: role) ?? 0) * 36
        return NSRect(x: area.minX + 40 + offset, y: area.maxY - 330 - offset, width: 480, height: 270)
    }
}
