import Foundation
import Testing

@Suite struct SmokeTests {
    @Test func bundleIdentifierIsTheApps() {
        #expect(Bundle.main.bundleIdentifier == "app.stagecast.mac")
    }
}
