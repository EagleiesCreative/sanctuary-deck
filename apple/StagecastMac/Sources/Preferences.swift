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

    /// Which display each output is on (by display id); nil = nothing chosen yet.
    var outputAssignment: [OutputRole: Int]? {
        get {
            guard let saved = defaults.dictionary(forKey: "outputAssignment") as? [String: Int] else { return nil }
            return Dictionary(uniqueKeysWithValues: saved.compactMap { key, id in OutputRole(rawValue: key).map { ($0, id) } })
        }
        nonmutating set {
            defaults.set(newValue.map { Dictionary(uniqueKeysWithValues: $0.map { ($0.key.rawValue, $0.value) }) }, forKey: "outputAssignment")
        }
    }

    /// Outputs shown as a normal window even on a secondary display.
    var windowedOutputs: Set<OutputRole> {
        get { Set((defaults.stringArray(forKey: "windowedOutputs") ?? []).compactMap(OutputRole.init(rawValue:))) }
        nonmutating set { defaults.set(newValue.map(\.rawValue).sorted(), forKey: "windowedOutputs") }
    }

    var stageLayout: StageLayout {
        get { defaults.string(forKey: "stageLayout").flatMap(StageLayout.init(rawValue:)) ?? .lyricsNext }
        nonmutating set { defaults.set(newValue.rawValue, forKey: "stageLayout") }
    }
}
