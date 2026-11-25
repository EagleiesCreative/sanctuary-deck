import AppKit
import Foundation

enum OutputRole: String, CaseIterable, Codable {
    case audience, stage
    var title: String { self == .audience ? "Audience" : "Stage" }
}

/// A connected display, identified by its stable display id (a list position would shift when a
/// monitor is unplugged).
struct DisplayInfo: Equatable {
    var id: Int
    var name: String
    var width: Int
    var height: Int
    var isPrimary: Bool

    /// The displays connected now; the first one is the primary (the one with the menu bar).
    @MainActor static func current() -> [DisplayInfo] {
        NSScreen.screens.enumerated().compactMap { i, screen in
            guard let id = screen.displayID else { return nil }
            return DisplayInfo(id: id, name: screen.localizedName, width: Int(screen.frame.width), height: Int(screen.frame.height), isPrimary: i == 0)
        }
    }
}

extension NSScreen {
    var displayID: Int? { (deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? NSNumber)?.intValue }
    @MainActor static func screen(forID id: Int) -> NSScreen? { screens.first { $0.displayID == id } }
}

struct PlannedWindow: Equatable {
    var displayID: Int
    /// A borderless window covering the display; otherwise a normal window on it.
    var fullscreen: Bool
}

/// Which output goes on which display and how: a pure function, so the rules are testable.
enum OutputPlan {
    /// - An output on the primary display is always a normal window, so it can't cover the operator window.
    /// - An output set to "windowed" is a normal window wherever it is.
    /// - Two outputs can't both fill one display: the first (Audience) does, the other is a window.
    /// - An output assigned to a display that isn't connected is left out.
    static func plan(assignment: [OutputRole: Int], windowed: Set<OutputRole>, displays: [DisplayInfo]) -> [OutputRole: PlannedWindow] {
        var plan: [OutputRole: PlannedWindow] = [:]
        var filled: Set<Int> = []
        for role in OutputRole.allCases {
            guard let id = assignment[role], let display = displays.first(where: { $0.id == id }) else { continue }
            let fullscreen = !display.isPrimary && !windowed.contains(role) && !filled.contains(id)
            if fullscreen { filled.insert(id) }
            plan[role] = PlannedWindow(displayID: id, fullscreen: fullscreen)
        }
        return plan
    }

    /// With nothing chosen yet: Audience, as a window, on the primary display.
    static func defaultAssignment(displays: [DisplayInfo]) -> [OutputRole: Int] {
        displays.first(where: \.isPrimary).map { [.audience: $0.id] } ?? [:]
    }
}
