import Foundation
import StagecastCore

/// The operator's saved settings. Other settings (displays, stage layout) are added with the screens that use them.
struct Preferences {
    var defaults: UserDefaults = .standard

    /// How slides change on the outputs (default: fade).
    var transitionKind: TransitionKind {
        get { defaults.string(forKey: "transitionKind").flatMap(TransitionKind.init(rawValue:)) ?? .fade }
        nonmutating set { defaults.set(newValue.rawValue, forKey: "transitionKind") }
    }

    /// Transition length in milliseconds, 0 (a cut) to 10 000.
    var transitionMs: Int {
        get { min(10_000, max(0, defaults.object(forKey: "transitionMs") as? Int ?? 500)) }
        nonmutating set { defaults.set(min(10_000, max(0, newValue)), forKey: "transitionMs") }
    }
}
