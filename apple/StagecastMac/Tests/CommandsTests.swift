import AppKit
import StagecastCore
import Testing
@testable import StagecastMac

@MainActor @Suite struct CommandsTests {
    @Test func shortcutTableMapsKeysToActions() {
        #expect(KeyAction.from(.right) == .next && KeyAction.from(.space) == .next && KeyAction.from(.pageDown) == .next)
        #expect(KeyAction.from(.left) == .prev && KeyAction.from(.pageUp) == .prev)
        #expect(KeyAction.from(.character("b")) == .blackout && KeyAction.from(.character("B")) == .blackout)
        #expect(KeyAction.from(.character("c")) == .clearText)
        #expect(KeyAction.from(.escape, modifiers: .shift) == .clearSlide)
        #expect(KeyAction.from(.escape) == nil)                              // a reflex Esc must never clear the screen
        #expect(KeyAction.from(.character("x")) == nil && KeyAction.from(.character("")) == nil)
    }

    @Test func commandOptionAndControlComboKeysAreNotShortcuts() {
        #expect(KeyAction.from(.right, modifiers: .command) == nil)
        #expect(KeyAction.from(.character("b"), modifiers: [.control]) == nil)
        #expect(KeyAction.from(.character("c"), modifiers: .option) == nil)
        #expect(KeyAction.from(.space, modifiers: .shift) == .next)          // Shift alone is fine
    }

    @Test func keyCodesBecomePressedKeys() {
        #expect(PressedKey.from(keyCode: 124, characters: nil) == .right && PressedKey.from(keyCode: 123, characters: nil) == .left)
        #expect(PressedKey.from(keyCode: 49, characters: " ") == .space && PressedKey.from(keyCode: 121, characters: nil) == .pageDown)
        #expect(PressedKey.from(keyCode: 116, characters: nil) == .pageUp && PressedKey.from(keyCode: 53, characters: nil) == .escape)
        #expect(PressedKey.from(keyCode: 11, characters: "b") == .character("b"))
        #expect(PressedKey.from(keyCode: 11, characters: nil) == nil)
    }

    @Test func typingFieldSuppressesShortcuts() {
        #expect(ShortcutGate.allows(isTextInput: false, isOperatorWindow: true))
        #expect(!ShortcutGate.allows(isTextInput: true, isOperatorWindow: true))
        #expect(!ShortcutGate.allows(isTextInput: false, isOperatorWindow: false))
    }

    @Test func actionsDriveTheModel() async throws {
        let m = AppModel(defaults: UserDefaults(suiteName: "test-\(UUID().uuidString)")!, machine: "t")
        await m.openLibrary(try TestLibrary.make())
        m.perform(.next)
        #expect(m.show.item == 0 && m.show.slide == 0)
        m.perform(.next); #expect(m.show.slide == 1)
        m.perform(.prev); #expect(m.show.slide == 0)
        m.perform(.blackout); #expect(m.show.blackout)
        m.perform(.clearText); #expect(m.show.clearText)
        m.perform(.clearSlide); #expect(m.show.item == -1)
    }

    @Test func transitionLengthIsClampedToTenSeconds() {
        let prefs = Preferences(defaults: UserDefaults(suiteName: "test-\(UUID().uuidString)")!)
        prefs.transitionMs = 99_999; #expect(prefs.transitionMs == 10_000)
        prefs.transitionMs = -5; #expect(prefs.transitionMs == 0)
        prefs.transitionMs = 750; #expect(prefs.transitionMs == 750)
        prefs.transitionKind = .pushLeft; #expect(prefs.transitionKind == .pushLeft)
    }

    @Test func transitionAndDisplayTitlesAreReadable() {
        #expect(TransitionKind.pushLeft.title == "Push left" && TransitionKind.splitV.title == "Split v" && TransitionKind.cut.title == "Cut")
        let tv = DisplayInfo(id: 7, name: "Projector", width: 1920, height: 1080, isPrimary: false)
        let main = DisplayInfo(id: 1, name: "Built-in", width: 1512, height: 982, isPrimary: true)
        #expect(DisplayChoice.title(tv) == "Projector · 1920×1080" && DisplayChoice.title(main) == "Built-in · 1512×982 (main)")
        #expect(DisplayChoice.options(displays: [main, tv]).map(\.id) == [nil, 1, 7])
        #expect(DisplayChoice.selection(for: 7, displays: [main, tv]) == 7 && DisplayChoice.selection(for: 9, displays: [main, tv]) == nil)
    }
}
