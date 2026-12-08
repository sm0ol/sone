// swift-tools-version: 5.10
import PackageDescription

let package = Package(
    name: "SoneAudio",
    platforms: [
        .iOS(.v17),
        .macOS(.v14),
    ],
    products: [
        .library(name: "SoneDSP", targets: ["SoneDSP"]),
        .library(name: "SoneAudioHost", targets: ["SoneAudioHost"]),
    ],
    targets: [
        .target(
            name: "SoneDSP",
            path: "Sources/SoneDSP",
            sources: ["src"],
            publicHeadersPath: "include",
            cxxSettings: [
                .headerSearchPath("include"),
                .headerSearchPath("src"),
                .define("SONE_DSP_NATIVE", to: "1"),
                .unsafeFlags([
                    "-std=c++20",
                    "-fno-exceptions",
                    "-fno-rtti",
                    "-ffp-contract=off",
                    "-O3",
                    "-fvisibility=hidden",
                ], .when(configuration: .release)),
                .unsafeFlags([
                    "-std=c++20",
                    "-fno-exceptions",
                    "-fno-rtti",
                ], .when(configuration: .debug)),
            ]
        ),
        .target(
            name: "SoneAudioHost",
            dependencies: ["SoneDSP"],
            path: "Sources/SoneAudioHost",
            linkerSettings: [
                .linkedFramework("AVFoundation"),
                .linkedFramework("AudioToolbox"),
                .linkedFramework("CoreAudio", .when(platforms: [.macOS])),
            ]
        ),
    ],
    cxxLanguageStandard: .cxx20
)
