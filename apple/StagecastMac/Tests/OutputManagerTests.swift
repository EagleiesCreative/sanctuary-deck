import AppKit
import StagecastCore
import Testing
@testable import StagecastMac

@MainActor @Suite struct OutputManagerTests {
    let primary = DisplayInfo(id: 1, name: "Built-in", width: 1512, height: 982, isPrimary: true)
    let projector = DisplayInfo(id: 2, name: "Projector", width: 1920, height: 1080, isPrimary: false)
    let stageTV = DisplayInfo(id: 3, name: "Stage TV", width: 1920, height: 1080, isPrimary: false)

    @Test func primaryDisplayOutputIsAlwaysWindowed() {
        let plan = OutputPlan.plan(assignment: [.audience: 1], windowed: [], displays: [primary, projector])
        #expect(plan == [.audience: PlannedWindow(displayID: 1, fullscreen: false)])
    }

    @Test func secondaryDisplayIsFullscreenUnlessTheOutputIsSetToWindowed() {
        #expect(OutputPlan.plan(assignment: [.audience: 2], windowed: [], displays: [primary, projector])[.audience] == PlannedWindow(displayID: 2, fullscreen: true))
        #expect(OutputPlan.plan(assignment: [.audience: 2], windowed: [.audience], displays: [primary, projector])[.audience] == PlannedWindow(displayID: 2, fullscreen: false))
    }

    @Test func eachOutputIsPlannedOnItsOwnDisplay() {
        let plan = OutputPlan.plan(assignment: [.audience: 2, .stage: 3], windowed: [.stage], displays: [primary, projector, stageTV])
        #expect(plan == [.audience: PlannedWindow(displayID: 2, fullscreen: true), .stage: PlannedWindow(displayID: 3, fullscreen: false)])
    }

    @Test func aMissingDisplayAssignmentIsDropped() {
        let plan = OutputPlan.plan(assignment: [.audience: 2, .stage: 99], windowed: [], displays: [primary, projector])
        #expect(plan.keys.sorted { $0.rawValue < $1.rawValue } == [.audience])
    }

    @Test func twoRolesOnOneDisplayCannotBothBeFullscreen() {
        let plan = OutputPlan.plan(assignment: [.audience: 2, .stage: 2], windowed: [], displays: [primary, projector])
        #expect(plan[.audience]?.fullscreen == true && plan[.stage]?.fullscreen == false && plan[.stage]?.displayID == 2)
    }

    @Test func noAssignmentPlansNothing() {
        #expect(OutputPlan.plan(assignment: [:], windowed: [], displays: [primary]).isEmpty)
        #expect(OutputPlan.plan(assignment: [.audience: 1], windowed: [], displays: []).isEmpty)
    }

    @Test func unpluggingADisplayReplansWithoutItsRole() {
        let assignment: [OutputRole: Int] = [.audience: 2, .stage: 3]
        #expect(OutputPlan.plan(assignment: assignment, windowed: [], displays: [primary, projector, stageTV]).count == 2)
        let after = OutputPlan.plan(assignment: assignment, windowed: [], displays: [primary, stageTV])
        #expect(after.keys.sorted { $0.rawValue < $1.rawValue } == [.stage])
    }

    @Test func defaultAssignmentIsAudienceOnThePrimaryDisplay() {
        #expect(OutputPlan.defaultAssignment(displays: [projector, primary]) == [.audience: 1])
        #expect(OutputPlan.defaultAssignment(displays: []).isEmpty)
    }

    @Test func preferencesRoundTripAssignmentWindowedAndLayout() {
        let defaults = UserDefaults(suiteName: "test-\(UUID().uuidString)")!
        let prefs = Preferences(defaults: defaults)
        #expect(prefs.outputAssignment == nil && prefs.windowedOutputs.isEmpty && prefs.stageLayout == .lyricsNext)
        prefs.outputAssignment = [.audience: 2, .stage: 3]
        prefs.windowedOutputs = [.stage]
        prefs.stageLayout = .nextLarge
        let again = Preferences(defaults: defaults)
        #expect(again.outputAssignment == [.audience: 2, .stage: 3] && again.windowedOutputs == [.stage] && again.stageLayout == .nextLarge)
    }

    @Test func managerOpensAndClosesAWindowedOutputOnTheMainDisplay() throws {
        let defaults = UserDefaults(suiteName: "test-\(UUID().uuidString)")!
        let mgr = OutputManager(prefs: Preferences(defaults: defaults))
        let main = try #require(DisplayInfo.current().first { $0.isPrimary })
        mgr.prefs.outputAssignment = [.audience: main.id]
        mgr.apply()
        #expect(mgr.openRoles == [.audience])
        var f = Frame.empty
        f.text = "Hello"
        mgr.update(frame: f)
        #expect(mgr.lastFrame.text == "Hello")
        mgr.closeAll()
        #expect(mgr.openRoles.isEmpty)
    }

    @Test func anOutputClosedByTheOperatorStaysClosedUntilShownAgain() throws {
        let defaults = UserDefaults(suiteName: "test-\(UUID().uuidString)")!
        let mgr = OutputManager(prefs: Preferences(defaults: defaults))
        let main = try #require(DisplayInfo.current().first { $0.isPrimary })
        mgr.prefs.outputAssignment = [.audience: main.id]
        mgr.apply()
        mgr.dismiss(.audience)                       // what Esc in the output window does
        mgr.apply()                                  // e.g. a display was plugged in
        #expect(mgr.openRoles.isEmpty)
        mgr.showOutputs()
        #expect(mgr.openRoles == [.audience])
        mgr.closeAll()
    }
}
