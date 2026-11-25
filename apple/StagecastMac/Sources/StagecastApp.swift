import SwiftUI

@main
struct StagecastApp: App {
    @State private var model: AppModel
    @State private var outputs: OutputManager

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
                    // Tests host the app too; they must not open real output windows.
                    if ProcessInfo.processInfo.environment["XCTestConfigurationFilePath"] == nil { outputs.apply() }
                }
        }
    }
}
