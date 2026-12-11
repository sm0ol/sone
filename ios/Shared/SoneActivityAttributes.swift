import ActivityKit
import Foundation

/// Shared Live Activity state between the main `Sone` iOS app and `SoneWidgets` extension.
/// Drives Dynamic Island (compact, minimal, expanded) and the Lock Screen Live Activity banner.
public struct SoneActivityAttributes: ActivityAttributes {
    public struct ContentState: Codable, Hashable, Sendable {
        public var isPlaying: Bool
        public var mode: String
        public var modeName: String
        public var mixPrint: String?
        public var modeCue: String
        public var skyPhase: String
        public var isLiveStream: Bool
        public var timerMode: String
        public var timerPhase: String
        public var timerEndDate: Date?
        public var timerStartDate: Date?
        public var timerRemainingSec: Int
        public var timerTotalSec: Int
        public var paperBase: String
        public var inkHex: String
        public var accentHex: String
        public var rustHex: String
        public var isDarkSky: Bool

        public init(
            isPlaying: Bool,
            mode: String,
            modeName: String,
            mixPrint: String? = nil,
            modeCue: String,
            skyPhase: String,
            isLiveStream: Bool,
            timerMode: String,
            timerPhase: String,
            timerEndDate: Date?,
            timerStartDate: Date?,
            timerRemainingSec: Int,
            timerTotalSec: Int,
            paperBase: String,
            inkHex: String,
            accentHex: String,
            rustHex: String,
            isDarkSky: Bool
        ) {
            self.isPlaying = isPlaying
            self.mode = mode
            self.modeName = modeName
            self.mixPrint = mixPrint
            self.modeCue = modeCue
            self.skyPhase = skyPhase
            self.isLiveStream = isLiveStream
            self.timerMode = timerMode
            self.timerPhase = timerPhase
            self.timerEndDate = timerEndDate
            self.timerStartDate = timerStartDate
            self.timerRemainingSec = timerRemainingSec
            self.timerTotalSec = timerTotalSec
            self.paperBase = paperBase
            self.inkHex = inkHex
            self.accentHex = accentHex
            self.rustHex = rustHex
            self.isDarkSky = isDarkSky
        }
    }

    public var sessionStartedAt: Date

    public init(sessionStartedAt: Date = Date()) {
        self.sessionStartedAt = sessionStartedAt
    }
}
