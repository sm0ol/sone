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
    targets: [
        .executableTarget(
            name: "SoneApp",
            path: "Sources/SoneApp",
            linkerSettings: [
                .linkedFramework("AppKit"),
                .linkedFramework("SwiftUI"),
                .linkedFramework("WebKit"),
                .linkedFramework("CoreAudio"),
                .linkedFramework("Carbon"),
                .linkedFramework("MediaPlayer"),
                .linkedFramework("ServiceManagement"),
            ]
        ),
    ]
)
