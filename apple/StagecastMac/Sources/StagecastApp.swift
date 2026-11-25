import SwiftUI

@main
struct StagecastApp: App {
    @State private var model: AppModel
    @State private var outputs: OutputManager
    @State private var keys = OperatorKeys()

    init() {
        let model = AppModel()
        let outputs = OutputManager(prefs: model.prefs)
        model.onFrame = { frame in outputs.update(frame: frame) }
        _model = State(initialValue: model)
        _outputs = State(initialValue: outputs)
    }

    var body: some Scene {
        WindowGroup {
            MainView()
                .environment(model)
                .task {
                    keys.install(model: model)
                    // Tests host the app too; they must not open real output windows.
                    if ProcessInfo.processInfo.environment["XCTestConfigurationFilePath"] == nil { outputs.apply() }
                }
        }
        .commands {
            ShowCommands(model: model, outputs: outputs)
            // One operator window: a second one would start a second show on the same outputs.
            CommandGroup(replacing: .newItem) {}
        }

        Window("Keyboard Shortcuts", id: "keys") { KeysHelpView() }
            .windowResizability(.contentSize)

        Settings { PreferencesView(model: model, outputs: outputs) }
    }
}
