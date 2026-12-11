import Foundation
import SoneDSP

/// The web mix object. Missing fields inherit the current mix for a patch or
/// the mode defaults for a replacement.
public struct SoneMixConfigPayload: Decodable, Sendable {
    private struct Music: Decodable, Sendable {
        let source: String?
        let hybridBalance: Float?
        let volume: Float?
        let bpm: Float?
        let brightness: Float?
        let keyIndex: Int32?
        let drumsEnabled: Bool?
        let lofiGroove: String?
        let lofiTimbre: String?
        let melodyEnabled: Bool?
        let ambientChapter: String?
        let palette: String?
    }

    private struct Binaural: Decodable, Sendable {
        let enabled: Bool?
        let beatHz: Float?
        let carrierHz: Float?
        let harmonicLock: Bool?
        let toneStyle: String?
        let deliveryMode: String?
        let volume: Float?
    }

    private struct Neural: Decodable, Sendable {
        let enabled: Bool?
        let modRateHz: Float?
        let depth: Float?
        let spatialMotion: Bool?
        let rhythmLock: Bool?
    }

    private struct NoiseTone: Decodable, Sendable {
        struct Sculpt: Decodable, Sendable {
            let tone: Float?
            let motion: Float?
        }

        let warmth: Float?
        let motion: Float?
        let meander: Bool?
        let perSound: [String: Sculpt]?
    }

    private let mode: String?
    private let masterVolume: Float?
    private let music: Music?
    private let binaural: Binaural?
    private let neural: Neural?
    private let noise: [String: Float]?
    private let noiseTone: NoiseTone?

    private static let modes = [
        "pure": SONE_MODE_PURE, "relax": SONE_MODE_RELAX, "focus": SONE_MODE_FOCUS,
        "adhd-beta": SONE_MODE_ADHD_BETA, "adhd-gamma": SONE_MODE_ADHD_GAMMA,
    ]
    private static let sources = [
        "ambient": SONE_SOURCE_AMBIENT, "lofi": SONE_SOURCE_LOFI, "hybrid": SONE_SOURCE_HYBRID,
    ]
    private static let grooves = [
        "auto": SONE_GROOVE_AUTO, "boom-bap": SONE_GROOVE_BOOM_BAP, "halftime-rim": SONE_GROOVE_HALFTIME_RIM,
        "minimal-pulse": SONE_GROOVE_MINIMAL_PULSE, "broken-neosoul": SONE_GROOVE_BROKEN_NEOSOUL,
    ]
    private static let timbres = [
        "auto": SONE_TIMBRE_AUTO, "felt-piano": SONE_TIMBRE_FELT_PIANO,
        "layered-keys": SONE_TIMBRE_LAYERED_KEYS, "dusty-rhodes": SONE_TIMBRE_DUSTY_RHODES,
    ]
    private static let chapters = [
        "auto": SONE_CHAPTER_AUTO, "warm-analog-cloud": SONE_CHAPTER_WARM_ANALOG_CLOUD,
        "fifths-shimmer": SONE_CHAPTER_FIFTHS_SHIMMER, "deep-sub-ocean": SONE_CHAPTER_DEEP_SUB_OCEAN,
        "crystalline-pulse": SONE_CHAPTER_CRYSTALLINE_PULSE, "felt-piano": SONE_CHAPTER_FELT_PIANO,
    ]
    private static let toneStyles = ["velvet": SONE_TONE_VELVET, "pure": SONE_TONE_PURE]
    private static let deliveryModes = [
        "auto": SONE_DELIVERY_AUTO, "binaural": SONE_DELIVERY_BINAURAL, "isochronic": SONE_DELIVERY_ISOCHRONIC,
    ]
    private static let palettes = [
        "auto": SONE_PALETTE_AUTO, "tide": SONE_PALETTE_TIDE, "felt": SONE_PALETTE_FELT,
        "hearth": SONE_PALETTE_HEARTH, "lattice": SONE_PALETTE_LATTICE, "ember": SONE_PALETTE_EMBER,
        "halo": SONE_PALETTE_HALO, "nocturne": SONE_PALETTE_NOCTURNE,
    ]

    static func defaultCConfig(mode: SoneMode = SONE_MODE_FOCUS) -> SoneEngineConfig {
        var cfg = SoneEngineConfig()
        sone_dsp_default_config(&cfg)
        cfg.mode = Int32(mode.rawValue)
        cfg.binaural_delivery = Int32(SONE_DELIVERY_AUTO.rawValue)
        cfg.lofi_groove = Int32(SONE_GROOVE_AUTO.rawValue)
        cfg.lofi_timbre = Int32(SONE_TIMBRE_AUTO.rawValue)
        cfg.ambient_chapter = Int32(SONE_CHAPTER_AUTO.rawValue)
        cfg.drums_enabled = 1
        cfg.melody_enabled = 1
        cfg.noise_warmth = 0.5
        cfg.noise_motion = 0.5
        cfg.noise_meander = 0

        // Mirror MODE_PRESETS for old presets and sparse initial configurations.
        let noise: (brown: Float, pink: Float, rain: Float, vinyl: Float)
        switch mode {
        case SONE_MODE_PURE:
            cfg.master_volume = 0.78
            cfg.music_source = Int32(SONE_SOURCE_AMBIENT.rawValue)
            (cfg.hybrid_balance, cfg.music_volume, cfg.bpm, cfg.brightness, cfg.key_index) = (0, 0.72, 70, 0.5, 0)
            (cfg.binaural_enabled, cfg.binaural_beat_hz, cfg.binaural_carrier_hz, cfg.binaural_volume) = (0, 8, 174, 0)
            (cfg.neural_enabled, cfg.neural_mod_rate_hz, cfg.neural_depth, cfg.neural_spatial_motion) = (0, 6, 0, 0)
            (cfg.noise_warmth, cfg.noise_motion) = (0.46, 0.22)
            noise = (0.42, 0, 0, 0)
        case SONE_MODE_RELAX:
            cfg.master_volume = 0.72
            cfg.music_source = Int32(SONE_SOURCE_AMBIENT.rawValue)
            (cfg.hybrid_balance, cfg.music_volume, cfg.bpm, cfg.brightness, cfg.key_index) = (0.1, 0.76, 66, 0.38, 3)
            (cfg.binaural_enabled, cfg.binaural_beat_hz, cfg.binaural_carrier_hz, cfg.binaural_volume) = (1, 8, 174, 0.32)
            (cfg.neural_enabled, cfg.neural_mod_rate_hz, cfg.neural_depth, cfg.neural_spatial_motion) = (1, 6, 0.28, 1)
            noise = (0.08, 0.12, 0.26, 0.06)
        case SONE_MODE_ADHD_BETA:
            cfg.master_volume = 0.8
            cfg.music_source = Int32(SONE_SOURCE_LOFI.rawValue)
            (cfg.hybrid_balance, cfg.music_volume, cfg.bpm, cfg.brightness, cfg.key_index) = (0.8, 0.78, 80, 0.68, 1)
            (cfg.binaural_enabled, cfg.binaural_beat_hz, cfg.binaural_carrier_hz, cfg.binaural_volume) = (1, 18, 220, 0.31)
            (cfg.neural_enabled, cfg.neural_mod_rate_hz, cfg.neural_depth, cfg.neural_spatial_motion) = (1, 18, 0.72, 1)
            noise = (0.16, 0, 0.06, 0.12)
        case SONE_MODE_ADHD_GAMMA:
            cfg.master_volume = 0.8
            cfg.music_source = Int32(SONE_SOURCE_HYBRID.rawValue)
            (cfg.hybrid_balance, cfg.music_volume, cfg.bpm, cfg.brightness, cfg.key_index) = (0.35, 0.68, 84, 0.72, 2)
            (cfg.binaural_enabled, cfg.binaural_beat_hz, cfg.binaural_carrier_hz, cfg.binaural_volume) = (1, 40, 200, 0.4)
            (cfg.neural_enabled, cfg.neural_mod_rate_hz, cfg.neural_depth, cfg.neural_spatial_motion) = (1, 20, 0.78, 1)
            noise = (0.24, 0.08, 0, 0.1)
        default:
            cfg.master_volume = 0.78
            cfg.music_source = Int32(SONE_SOURCE_HYBRID.rawValue)
            (cfg.hybrid_balance, cfg.music_volume, cfg.bpm, cfg.brightness, cfg.key_index) = (0.55, 0.72, 74, 0.58, 0)
            (cfg.binaural_enabled, cfg.binaural_beat_hz, cfg.binaural_carrier_hz, cfg.binaural_volume) = (1, 14, 196, 0.28)
            (cfg.neural_enabled, cfg.neural_mod_rate_hz, cfg.neural_depth, cfg.neural_spatial_motion) = (1, 14, 0.42, 1)
            noise = (0.14, 0.06, 0.14, 0)
        }
        cfg.binaural_harmonic_lock = 1
        cfg.binaural_tone_style = Int32(SONE_TONE_VELVET.rawValue)
        cfg.atmos_level = (noise.brown, noise.pink, 0, noise.rain, noise.vinyl, 0, 0, 0, 0, 0)
        cfg.atmos_tone = (-1, -1, -1, -1, -1, -1, -1, -1, -1, -1)
        cfg.atmos_motion = cfg.atmos_tone
        return cfg
    }

    func fillCConfig(into cfg: inout SoneEngineConfig, replacing: Bool) {
        let mode = mode.flatMap { Self.modes[$0] }
        if replacing {
            cfg = Self.defaultCConfig(mode: mode ?? SONE_MODE_FOCUS)
        } else if let mode {
            cfg.mode = Int32(mode.rawValue)
        }

        cfg.master_volume = masterVolume ?? cfg.master_volume
        if let music {
            cfg.music_source = Self.sources[music.source ?? ""].map { Int32($0.rawValue) } ?? cfg.music_source
            cfg.hybrid_balance = music.hybridBalance ?? cfg.hybrid_balance
            cfg.music_volume = music.volume ?? cfg.music_volume
            cfg.bpm = music.bpm ?? cfg.bpm
            cfg.brightness = music.brightness ?? cfg.brightness
            cfg.key_index = music.keyIndex ?? cfg.key_index
            cfg.drums_enabled = music.drumsEnabled.map { $0 ? 1 : 0 } ?? cfg.drums_enabled
            cfg.lofi_groove = Self.grooves[music.lofiGroove ?? ""].map { Int32($0.rawValue) } ?? cfg.lofi_groove
            cfg.lofi_timbre = Self.timbres[music.lofiTimbre ?? ""].map { Int32($0.rawValue) } ?? cfg.lofi_timbre
            cfg.melody_enabled = music.melodyEnabled.map { $0 ? 1 : 0 } ?? cfg.melody_enabled
            cfg.ambient_chapter = Self.chapters[music.ambientChapter ?? ""].map { Int32($0.rawValue) } ?? cfg.ambient_chapter
            cfg.palette = Self.palettes[music.palette ?? ""].map { Int32($0.rawValue) } ?? cfg.palette
        }
        if let binaural {
            cfg.binaural_enabled = binaural.enabled.map { $0 ? 1 : 0 } ?? cfg.binaural_enabled
            cfg.binaural_beat_hz = binaural.beatHz ?? cfg.binaural_beat_hz
            cfg.binaural_carrier_hz = binaural.carrierHz ?? cfg.binaural_carrier_hz
            cfg.binaural_harmonic_lock = binaural.harmonicLock.map { $0 ? 1 : 0 } ?? cfg.binaural_harmonic_lock
            cfg.binaural_tone_style = Self.toneStyles[binaural.toneStyle ?? ""].map { Int32($0.rawValue) } ?? cfg.binaural_tone_style
            cfg.binaural_delivery = Self.deliveryModes[binaural.deliveryMode ?? ""].map { Int32($0.rawValue) } ?? cfg.binaural_delivery
            cfg.binaural_volume = binaural.volume ?? cfg.binaural_volume
        }
        if let neural {
            cfg.neural_enabled = neural.enabled.map { $0 ? 1 : 0 } ?? cfg.neural_enabled
            cfg.neural_mod_rate_hz = neural.modRateHz ?? cfg.neural_mod_rate_hz
            cfg.neural_depth = neural.depth ?? cfg.neural_depth
            cfg.neural_spatial_motion = neural.spatialMotion.map { $0 ? 1 : 0 } ?? cfg.neural_spatial_motion
            cfg.neural_rhythm_lock = neural.rhythmLock.map { $0 ? 1 : 0 } ?? cfg.neural_rhythm_lock
        }
        if let noise {
            Self.fillAtmospheres(into: &cfg.atmos_level) { noise[$0] }
        }
        if let noiseTone {
            cfg.noise_warmth = noiseTone.warmth ?? cfg.noise_warmth
            cfg.noise_motion = noiseTone.motion ?? cfg.noise_motion
            cfg.noise_meander = noiseTone.meander.map { $0 ? 1 : 0 } ?? cfg.noise_meander
            Self.fillAtmospheres(into: &cfg.atmos_tone) { noiseTone.perSound?[$0]?.tone }
            Self.fillAtmospheres(into: &cfg.atmos_motion) { noiseTone.perSound?[$0]?.motion }
        }
    }

    private static func fillAtmospheres<T>(into tuple: inout T, value: (String) -> Float?) {
        withUnsafeMutableBytes(of: &tuple) { bytes in
            let values = bytes.bindMemory(to: Float.self)
            for (index, name) in soneAtmosphereNames.enumerated() {
                if let level = value(name) { values[index] = level }
            }
        }
    }
}

// In SoneAtmosphereIndex order.
let soneAtmosphereNames = ["brown", "pink", "white", "rain", "vinyl", "fire", "wind", "waves", "thunder", "bowl"]

struct SonePlaybackSettings {
    static let outputRoutes = [
        "auto": SONE_ROUTE_AUTO, "headphones": SONE_ROUTE_HEADPHONES, "laptop": SONE_ROUTE_LAPTOP,
        "phone": SONE_ROUTE_PHONE, "external": SONE_ROUTE_EXTERNAL, "speakers": SONE_ROUTE_SPEAKERS,
    ]
    static let circadianPhases = [
        "dawn": SONE_CIRCADIAN_DAWN, "day": SONE_CIRCADIAN_DAY,
        "golden": SONE_CIRCADIAN_GOLDEN, "moonlit": SONE_CIRCADIAN_MOONLIT,
    ]

    var isPlaying = false
    var outputRoute = SONE_ROUTE_AUTO
    var circadianPhase = SONE_CIRCADIAN_DAY
    var masterWarmth: Float = 0
    var sleepFadeGain: Float = 1
    var sleepRemainingSec: Float = 0
    var sleepWindowSec: Float = 0
    var sessionAgeSeconds: Float = 0
    var neuralBypass = false
    var arcBeatHz: Float = 0
    var arcNeuralHz: Float = 0

    func fillCConfig(into cfg: inout SoneEngineConfig) {
        cfg.is_playing = isPlaying ? 1 : 0
        cfg.output_route = Int32(outputRoute.rawValue)
        cfg.circadian_phase = Int32(circadianPhase.rawValue)
        cfg.master_warmth_tilt = masterWarmth
        cfg.sleep_fade_gain = sleepFadeGain
        cfg.sleep_remaining_sec = sleepRemainingSec
        cfg.sleep_window_sec = sleepWindowSec
        cfg.session_age_sec = sessionAgeSeconds
        cfg.neural_bypass = neuralBypass ? 1 : 0
        cfg.arc_beat_override_hz = arcBeatHz
        cfg.arc_neural_override_hz = arcNeuralHz
    }
}

public struct SoneTelemetryPayload: Encodable, Sendable {
    public struct SessionArc: Codable, Sendable {
        public let active: Bool
        public let phase: String
        public let phaseLabel: String
        public let progress: Float
        public let currentBeatHz: Float
        public let targetBeatHz: Float
        public let entryBeatHz: Float

        public init(active: Bool, phase: String, phaseLabel: String, progress: Float,
                    currentBeatHz: Float, targetBeatHz: Float, entryBeatHz: Float) {
            self.active = active
            self.phase = phase
            self.phaseLabel = phaseLabel
            self.progress = progress
            self.currentBeatHz = currentBeatHz
            self.targetBeatHz = targetBeatHz
            self.entryBeatHz = entryBeatHz
        }
    }

    public let isPlaying: Bool
    public let leftEarHz: Float
    public let rightEarHz: Float
    public let activeCarrierHz: Float
    public let activeBeatHz: Float
    public let activeDeliveryMode: String
    public let audioOutputRoute: String
    public let musicalRootHz: Float
    public let currentChordName: String
    public let sampleKitLoaded: Bool
    public let macroPhaseLabel: String
    public let sessionArc: SessionArc
    public let rmsLeft: Float
    public let rmsRight: Float
    public let peakLinear: Float
    public let keyLabel: String
    public let modalFamily: String
    public let activeVoices: Int32
    private let leftAnalyser = NullAnalyser()
    private let rightAnalyser = NullAnalyser()
    private let masterAnalyser = NullAnalyser()

    init(_ telemetry: SoneTelemetry, targetBeatHz: Float, sessionArc: SessionArc?) {
        isPlaying = telemetry.is_playing != 0
        leftEarHz = telemetry.left_ear_hz
        rightEarHz = telemetry.right_ear_hz
        activeCarrierHz = telemetry.active_carrier_hz
        activeBeatHz = telemetry.active_beat_hz
        activeDeliveryMode = telemetry.active_delivery_mode == Int32(SONE_DELIVERY_ISOCHRONIC.rawValue)
            ? "isochronic" : "binaural"
        audioOutputRoute = SonePlaybackSettings.outputRoutes.first {
            Int32($0.value.rawValue) == telemetry.output_route
        }?.key ?? "auto"
        musicalRootHz = telemetry.musical_root_hz
        currentChordName = Self.decodeCString(telemetry.chord_name)
        sampleKitLoaded = telemetry.sample_kit_loaded != 0
        macroPhaseLabel = Self.decodeCString(telemetry.macro_phase_label)
        self.sessionArc = sessionArc ?? SessionArc(
            active: false, phase: "idle", phaseLabel: "", progress: 0,
            currentBeatHz: targetBeatHz, targetBeatHz: targetBeatHz, entryBeatHz: targetBeatHz
        )
        rmsLeft = telemetry.rms_left
        rmsRight = telemetry.rms_right
        peakLinear = telemetry.peak_linear
        keyLabel = Self.decodeCString(telemetry.key_label)
        modalFamily = Self.decodeCString(telemetry.modal_family)
        activeVoices = telemetry.active_voices
    }

    private struct NullAnalyser: Encodable, Sendable {
        func encode(to encoder: Encoder) throws {
            var value = encoder.singleValueContainer()
            try value.encodeNil()
        }
    }

    private static func decodeCString<T>(_ value: T) -> String {
        withUnsafeBytes(of: value) { bytes in
            String(decoding: bytes.prefix { $0 != 0 }, as: UTF8.self)
        }
    }
}
