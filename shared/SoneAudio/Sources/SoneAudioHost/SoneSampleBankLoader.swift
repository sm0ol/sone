import AVFoundation
import Foundation
import SoneDSP

/// The DSP writes into this arena during registration and reads the published
/// regions during render. The host retains it until after DSP destruction.
final class SoneSampleArena: @unchecked Sendable {
    #if os(iOS)
    static let capacity = 32_000_000
    #else
    static let capacity = 40_000_000
    #endif

    let buffer = UnsafeMutableBufferPointer<Float>.allocate(capacity: capacity)

    deinit {
        buffer.deallocate()
    }
}

struct SoneDecodedSample {
    let bank: SoneSampleBank
    let note: Int32
    let velocity: Int32
    let tuneCents: Float
    let pcm: AVAudioPCMBuffer
}

final class SoneSampleBankLoader: Sendable {
    private struct Manifest: Decodable {
        struct Entry: Decodable {
            let midi: Int32?
            let vel: String
            let url: String
            let tuneCents: Float?
        }

        let instruments: [String: [Entry]]
        let drums: [String: [Entry]]
    }

    private struct Asset {
        let file: URL
        let bank: SoneSampleBank
        let note: Int32
        let velocity: Int32
        let tuneCents: Float
    }

    private let queue = DispatchQueue(label: "dev.srob.sone.sample-bank", qos: .utility)

    func load(
        webRootURL: URL,
        register: @escaping @Sendable (SoneDecodedSample) -> Bool
    ) {
        queue.async {
            let root = webRootURL.appendingPathComponent("samples", isDirectory: true)
            guard FileManager.default.fileExists(atPath: root.path) else { return }

            for asset in Self.assets(in: root) {
                let shouldContinue = autoreleasepool {
                    guard let pcm = Self.decode(asset) else { return true }
                    return register(SoneDecodedSample(
                        bank: asset.bank, note: asset.note, velocity: asset.velocity,
                        tuneCents: asset.tuneCents, pcm: pcm
                    ))
                }
                if !shouldContinue { break }
            }
        }
    }

    private static func assets(in root: URL) -> [Asset] {
        let instruments = [
            ("piano", SONE_BANK_PIANO), ("rhodes", SONE_BANK_RHODES), ("bass", SONE_BANK_BASS),
            ("shimmer", SONE_BANK_SHIMMER), ("guitar", SONE_BANK_GUITAR), ("cello", SONE_BANK_CELLO),
        ]
        let drums = [
            ("kick", SONE_DRUM_KICK), ("snare", SONE_DRUM_SNARE), ("rim", SONE_DRUM_RIM),
            ("hatClosed", SONE_DRUM_HAT_CLOSED), ("hatOpen", SONE_DRUM_HAT_OPEN), ("shaker", SONE_DRUM_SHAKER),
        ]
        let manifest = (try? Data(contentsOf: root.appendingPathComponent("manifest.json"))).flatMap {
            try? JSONDecoder().decode(Manifest.self, from: $0)
        }
        let samplePrefix = "/samples/"

        func asset(_ entry: Manifest.Entry, bank: SoneSampleBank, note: Int32) -> Asset? {
            guard entry.url.hasPrefix(samplePrefix) else { return nil }
            return Asset(
                file: root.appendingPathComponent(String(entry.url.dropFirst(samplePrefix.count))),
                bank: bank, note: note, velocity: entry.vel == "soft" ? 0 : 1, tuneCents: entry.tuneCents ?? 0
            )
        }

        var assets: [Asset] = []
        for (name, kind) in drums {
            for entry in manifest?.drums[name] ?? [] {
                if let sample = asset(entry, bank: SONE_BANK_DRUMS, note: Int32(kind.rawValue)) {
                    assets.append(sample)
                }
            }
        }
        for (name, bank) in instruments {
            for entry in manifest?.instruments[name] ?? [] {
                if let note = entry.midi, let sample = asset(entry, bank: bank, note: note) {
                    assets.append(sample)
                }
            }
        }
        let beds = Int(SONE_ATMOS_RAIN.rawValue)...Int(SONE_ATMOS_THUNDER.rawValue)
        for index in beds {
            assets.append(Asset(
                file: root.appendingPathComponent("atmosphere", isDirectory: true)
                    .appendingPathComponent(soneAtmosphereNames[index]).appendingPathExtension("mp3"),
                bank: SONE_BANK_ATMOSPHERE, note: Int32(index), velocity: 1, tuneCents: 0
            ))
        }
        return assets
    }

    private static func decode(_ asset: Asset) -> AVAudioPCMBuffer? {
        guard let file = try? AVAudioFile(forReading: asset.file, commonFormat: .pcmFormatFloat32, interleaved: false),
              file.length > 0 else { return nil }
        let input = file.processingFormat
        let isAtmosphere = asset.bank == SONE_BANK_ATMOSPHERE
        let keepStereo = isAtmosphere
            || asset.bank == SONE_BANK_PIANO
            || asset.bank == SONE_BANK_RHODES
            || asset.bank == SONE_BANK_DRUMS
        let channels = keepStereo ? min(input.channelCount, 2) : 1
        #if os(iOS)
        let instrumentRate: Double = asset.bank == SONE_BANK_DRUMS ? 44_100 : 32_000
        #else
        let instrumentRate: Double = 44_100
        #endif
        let rate = min(input.sampleRate, isAtmosphere ? 22_050 : instrumentRate)
        let estimatedFrames = ceil(Double(file.length) * rate / input.sampleRate)
        guard estimatedFrames > 0,
              (estimatedFrames + 1_024) * Double(channels) <= Double(SoneSampleArena.capacity),
              let format = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: rate,
                                         channels: channels, interleaved: false),
              let pcm = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(estimatedFrames) + 1_024)
        else { return nil }

        if input == format {
            guard (try? file.read(into: pcm)) != nil else { return nil }
        } else {
            guard let converter = AVAudioConverter(from: input, to: format),
                  let chunk = AVAudioPCMBuffer(pcmFormat: input, frameCapacity: 8_192) else { return nil }
            converter.downmix = true
            let source = ConverterInput(file: file, chunk: chunk)
            var error: NSError?
            let result = converter.convert(to: pcm, error: &error) { packets, status in
                source.read(packets: packets, status: status)
            }
            guard error == nil, !source.failed, result != .error else { return nil }
        }
        return pcm.frameLength > 0 ? pcm : nil
    }

    /// AVAudioConverter invokes its input block synchronously during convert.
    /// The file and scratch buffer stay confined to that conversion.
    private final class ConverterInput: @unchecked Sendable {
        let file: AVAudioFile
        let chunk: AVAudioPCMBuffer
        private var remainingFrames: AVAudioFramePosition
        var failed = false

        init(file: AVAudioFile, chunk: AVAudioPCMBuffer) {
            self.file = file
            self.chunk = chunk
            remainingFrames = file.length
        }

        func read(packets: AVAudioPacketCount, status: UnsafeMutablePointer<AVAudioConverterInputStatus>) -> AVAudioBuffer? {
            let frames = min(AVAudioFramePosition(min(packets, chunk.frameCapacity)), remainingFrames)
            guard !failed, frames > 0 else {
                status.pointee = .endOfStream
                return nil
            }
            do {
                try file.read(into: chunk, frameCount: AVAudioFrameCount(frames))
                remainingFrames -= AVAudioFramePosition(chunk.frameLength)
                if chunk.frameLength > 0 {
                    status.pointee = .haveData
                    return chunk
                }
            } catch {
                failed = true
            }
            status.pointee = .endOfStream
            return nil
        }
    }
}
