import SwiftUI

@main
struct StagecastApp: App {
    @State private var model = AppModel()

    var body: some Scene {
        WindowGroup {
            MainView().environment(model)
        }
    }
}
