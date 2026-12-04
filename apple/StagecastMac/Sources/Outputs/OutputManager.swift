import AppKit
import StagecastCore

/// Opens, moves and closes the output windows as the displays and settings change, and gives every
/// window the latest frame.
@MainActor
final class OutputManager {
    var prefs: Preferences
    private(set) var lastFrame = Frame.empty
    private let state = OutputState()
    private var windows: [OutputRole: (window: OutputWindow, planned: PlannedWindow)] = [:]
    /// Outputs the operator closed (Esc); they stay closed until "Show Outputs".
    private var dismissed: Set<OutputRole> = []
    nonisolated(unsafe) private var observer: NSObjectProtocol?

    var openRoles: Set<OutputRole> { Set(windows.keys) }

    init(prefs: Preferences) {
        self.prefs = prefs
        observer = NotificationCenter.default.addObserver(forName: NSApplication.didChangeScreenParametersNotification, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated { self?.apply() }
        }
    }

    deinit { if let observer { NotificationCenter.default.removeObserver(observer) } }

    /// Brings the open windows in line with the displays and the saved assignment.
    func apply(displays: [DisplayInfo] = DisplayInfo.current()) {
        state.layout = prefs.stageLayout
        let assignment = prefs.outputAssignment ?? OutputPlan.defaultAssignment(displays: displays)
        let plan = OutputPlan.plan(assignment: assignment, windowed: prefs.windowedOutputs, displays: displays)
        for role in OutputRole.allCases {
            guard let planned = plan[role], !dismissed.contains(role), let screen = NSScreen.screen(forID: planned.displayID) else {
                close(role)
                continue
            }
            if let open = windows[role], open.planned == planned {
                if planned.fullscreen { open.window.setFrame(screen.frame, display: true) }   // resolution changed
                continue
            }
            close(role)
            let window = OutputWindow(role: role, state: state, planned: planned, screen: screen)
            window.onEscape = { [weak self] in self?.dismiss(role) }
            windows[role] = (window, planned)
            window.orderFront(nil)
        }
    }

    /// Hands the new frame to every output. A window opened later shows it at once.
    func update(frame: Frame) {
        guard frame != lastFrame else { return }
        lastFrame = frame
        state.frame = frame
    }

    /// Closes one output and keeps it closed (what Esc in an output window does).
    func dismiss(_ role: OutputRole) {
        dismissed.insert(role)
        close(role)
    }

    func showOutputs() {
        dismissed = []
        apply()
    }

    func hideOutputs() { OutputRole.allCases.forEach(dismiss) }

    func closeAll() { OutputRole.allCases.forEach(close) }

    private func close(_ role: OutputRole) {
        guard let open = windows.removeValue(forKey: role) else { return }
        open.window.onEscape = nil
        open.window.orderOut(nil)
        open.window.close()
    }
}
