// swift-tools-version: 6.0
import PackageDescription

// Deployment targets: macOS 14 / iOS 17 are the oldest that give us @Observable-era Foundation and
// modern concurrency without availability checks; lower them only if a user needs an older system.
let package = Package(
    name: "StagecastCore",
    platforms: [.macOS(.v14), .iOS(.v17)],
    products: [.library(name: "StagecastCore", targets: ["StagecastCore"])],
    targets: [
        .target(name: "StagecastCore", resources: [.copy("Resources/kjv.json")]),
        .testTarget(
            name: "StagecastCoreTests",
            dependencies: ["StagecastCore"],
            resources: [.copy("Fixtures")]
        ),
    ]
)
