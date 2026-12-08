// swift-tools-version: 5.10
import PackageDescription

let package = Package(
    name: "SoneApp",
    platforms: [
        .macOS(.v14),
    ],
    products: [
        .executable(name: "Sone", targets: ["SoneApp"]),
    ],
    dependencies: [
        .package(path: "../shared/SoneAudio"),
    ],
    targets: [
        .executableTarget(
            name: "SoneApp",
            dependencies: [.product(name: "SoneAudioHost", package: "SoneAudio")],
            path: "Sources/SoneApp",
            linkerSettings: [
                .linkedFramework("AppKit"),
                .linkedFramework("SwiftUI"),
                .linkedFramework("WebKit"),
                .linkedFramework("AVFoundation"),
                .linkedFramework("AudioToolbox"),
                .linkedFramework("CoreAudio"),
                .linkedFramework("Carbon"),
                .linkedFramework("MediaPlayer"),
                .linkedFramework("ServiceManagement"),
            ]
        ),
    ]
)
