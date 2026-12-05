import CoreAudio
import Foundation

/// Monitors macOS CoreAudio metadata (`kAudioDevicePropertyDeviceIsRunningSomewhere`) across
/// audio input devices to detect when Zoom, Google Meet, Slack Huddles, or FaceTime activates
/// a microphone — WITHOUT requesting microphone access or triggering any privacy prompt.
@MainActor
final class CallActivityMonitor {
    var onMicActiveChanged: ((Bool) -> Void)?

    private var timer: Timer?
    private var lastMicActive: Bool = false
    private var resumeWorkItem: DispatchWorkItem?

    func start() {
        guard timer == nil else { return }
        // Lightweight 1.5s CoreAudio metadata check (zero mic capture, negligible CPU)
        let poll = Timer(timeInterval: 1.5, repeats: true) { [weak self] _ in
            Task { @MainActor [weak self] in
                self?.checkMicActivity()
            }
        }
        RunLoop.main.add(poll, forMode: .common)
        timer = poll
    }

    func stop() {
        timer?.invalidate()
        timer = nil
        resumeWorkItem?.cancel()
        resumeWorkItem = nil
    }

    private func checkMicActivity() {
        let active = Self.isAnyInputDeviceRunning()
        if active == lastMicActive { return }

        if active {
            resumeWorkItem?.cancel()
            resumeWorkItem = nil
            lastMicActive = true
            onMicActiveChanged?(true)
        } else {
            // Calm 1.8s debounce before resuming so brief mic handoffs never jitter
            resumeWorkItem?.cancel()
            let item = DispatchWorkItem { [weak self] in
                guard let self else { return }
                if !Self.isAnyInputDeviceRunning() {
                    self.lastMicActive = false
                    self.onMicActiveChanged?(false)
                }
            }
            resumeWorkItem = item
            DispatchQueue.main.asyncAfter(deadline: .now() + 1.8, execute: item)
        }
    }

    private static func isAnyInputDeviceRunning() -> Bool {
        var address = AudioObjectPropertyAddress(
            mSelector: kAudioHardwarePropertyDevices,
            mScope: kAudioObjectPropertyScopeGlobal,
            mElement: kAudioObjectPropertyElementMain
        )

        var dataSize: UInt32 = 0
        guard AudioObjectGetPropertyDataSize(
            AudioObjectID(kAudioObjectSystemObject),
            &address,
            0,
            nil,
            &dataSize
        ) == noErr, dataSize > 0 else {
            return false
        }

        let count = Int(dataSize) / MemoryLayout<AudioDeviceID>.size
        var deviceIDs = [AudioDeviceID](repeating: 0, count: count)
        guard AudioObjectGetPropertyData(
            AudioObjectID(kAudioObjectSystemObject),
            &address,
            0,
            nil,
            &dataSize,
            &deviceIDs
        ) == noErr else {
            return false
        }

        for deviceID in deviceIDs {
            // Confirm device has at least 1 input channel (skip output-only devices)
            var streamAddress = AudioObjectPropertyAddress(
                mSelector: kAudioDevicePropertyStreamConfiguration,
                mScope: kAudioDevicePropertyScopeInput,
                mElement: kAudioObjectPropertyElementMain
            )
            var streamSize: UInt32 = 0
            if AudioObjectGetPropertyDataSize(deviceID, &streamAddress, 0, nil, &streamSize) != noErr || streamSize == 0 {
                continue
            }
            let rawPtr = UnsafeMutableRawPointer.allocate(
                byteCount: Int(streamSize),
                alignment: MemoryLayout<AudioBufferList>.alignment
            )
            defer { rawPtr.deallocate() }
            guard AudioObjectGetPropertyData(deviceID, &streamAddress, 0, nil, &streamSize, rawPtr) == noErr else {
                continue
            }
            let bufferList = UnsafeMutableAudioBufferListPointer(rawPtr.assumingMemoryBound(to: AudioBufferList.self))
            let inputChannels = bufferList.reduce(0) { $0 + Int($1.mNumberChannels) }
            if inputChannels == 0 { continue }

            // Check if any process is actively reading from this input device
            var runningAddress = AudioObjectPropertyAddress(
                mSelector: kAudioDevicePropertyDeviceIsRunningSomewhere,
                mScope: kAudioDevicePropertyScopeInput,
                mElement: kAudioObjectPropertyElementMain
            )
            var isRunning: UInt32 = 0
            var runningSize = UInt32(MemoryLayout<UInt32>.size)
            if AudioObjectGetPropertyData(deviceID, &runningAddress, 0, nil, &runningSize, &isRunning) == noErr,
               isRunning != 0 {
                return true
            }
        }

        return false
    }
}
