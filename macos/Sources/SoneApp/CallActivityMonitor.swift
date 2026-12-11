import CoreAudio
import Foundation

/// Observes input-device activity without opening a microphone stream.
@MainActor
final class CallActivityMonitor {
    var onMicActiveChanged: ((Bool) -> Void)?

    private struct Listener {
        // CoreAudio removes a listener by block identity. Use its C signatures so
        // Swift does not bridge the same closure into two different Objective-C blocks.
        typealias Block = @convention(block) (UInt32, UnsafePointer<AudioObjectPropertyAddress>) -> Void
        private typealias Registration = @convention(c) (
            AudioObjectID, UnsafePointer<AudioObjectPropertyAddress>, DispatchQueue?, @escaping Block
        ) -> OSStatus
        private static let register: Registration = AudioObjectAddPropertyListenerBlock
        private static let unregister: Registration = AudioObjectRemovePropertyListenerBlock

        let object: AudioObjectID
        let address: AudioObjectPropertyAddress
        let block: Block

        init?(_ object: AudioObjectID, _ address: AudioObjectPropertyAddress, block: @escaping Block) {
            self.object = object
            self.address = address
            self.block = block
            var address = address
            guard Self.register(object, &address, .main, block) == noErr else { return nil }
        }

        func remove() {
            var address = address
            _ = Self.unregister(object, &address, .main, block)
        }

        var running: Bool? {
            var address = address
            var value: UInt32 = 0
            var size = UInt32(MemoryLayout.size(ofValue: value))
            guard AudioObjectGetPropertyData(object, &address, 0, nil, &size, &value) == noErr else { return nil }
            return value != 0
        }
    }

    private let system = AudioObjectID(kAudioObjectSystemObject)
    private let devicesAddress = AudioObjectPropertyAddress(
        mSelector: kAudioHardwarePropertyDevices,
        mScope: kAudioObjectPropertyScopeGlobal,
        mElement: kAudioObjectPropertyElementMain
    )
    private var devicesListener: Listener?
    private var streamConfigListeners: [AudioDeviceID: Listener] = [:]
    private var inputListeners: [AudioDeviceID: [Listener]] = [:]
    private var lastMicActive = false
    private var onsetWorkItem: DispatchWorkItem?
    private var resumeWorkItem: DispatchWorkItem?

    func start() {
        guard devicesListener == nil else { return }
        devicesListener = Listener(system, devicesAddress) { [weak self] _, _ in
            self?.refreshDevices()
        }
        refreshDevices()
    }

    func stop() {
        devicesListener?.remove()
        devicesListener = nil
        for listener in streamConfigListeners.values {
            listener.remove()
        }
        streamConfigListeners.removeAll()
        for listeners in inputListeners.values {
            for listener in listeners { listener.remove() }
        }
        inputListeners.removeAll()
        onsetWorkItem?.cancel()
        onsetWorkItem = nil
        resumeWorkItem?.cancel()
        resumeWorkItem = nil
        lastMicActive = false
    }

    private func refreshDevices() {
        guard devicesListener != nil else { return }
        var address = devicesAddress
        var size: UInt32 = 0
        guard AudioObjectGetPropertyDataSize(system, &address, 0, nil, &size) == noErr else { return }
        let stride = MemoryLayout<AudioDeviceID>.stride
        var devices = [AudioDeviceID](repeating: 0, count: Int(size) / stride)
        if !devices.isEmpty {
            guard AudioObjectGetPropertyData(system, &address, 0, nil, &size, &devices) == noErr else { return }
        }
        let allDevices = Set(devices.prefix(Int(size) / stride))
        for device in Set(streamConfigListeners.keys).subtracting(allDevices) {
            streamConfigListeners.removeValue(forKey: device)?.remove()
        }
        for device in allDevices where streamConfigListeners[device] == nil {
            var streamAddress = AudioObjectPropertyAddress(
                mSelector: kAudioDevicePropertyStreamConfiguration,
                mScope: kAudioObjectPropertyScopeInput,
                mElement: kAudioObjectPropertyElementMain
            )
            if AudioObjectHasProperty(device, &streamAddress),
               let listener = Listener(device, streamAddress, block: { [weak self] _, _ in
                   self?.refreshDevices()
               }) {
                streamConfigListeners[device] = listener
            }
        }
        let inputs = Set(allDevices.filter {
            Self.hasChannels($0, scope: kAudioObjectPropertyScopeInput) == true
        })
        for device in Set(inputListeners.keys).subtracting(inputs) {
            inputListeners.removeValue(forKey: device)?.forEach { $0.remove() }
        }
        for device in inputs where inputListeners[device] == nil {
            var listeners: [Listener] = []
            for scope in [kAudioObjectPropertyScopeInput, kAudioObjectPropertyScopeGlobal] {
                // Also observe global notifications, but only use global I/O as a mic
                // signal when the device is known to have no output channels.
                if scope == kAudioObjectPropertyScopeGlobal, listeners.isEmpty,
                   Self.hasChannels(device, scope: kAudioObjectPropertyScopeOutput) != false { continue }
                var running = AudioObjectPropertyAddress(
                    mSelector: kAudioDevicePropertyDeviceIsRunningSomewhere,
                    mScope: scope,
                    mElement: kAudioObjectPropertyElementMain
                )
                guard AudioObjectHasProperty(device, &running) else { continue }
                let listener = Listener(device, running) { [weak self] _, _ in
                    self?.checkMicActivity()
                }
                if let listener { listeners.append(listener) }
            }
            if !listeners.isEmpty { inputListeners[device] = listeners }
        }
        checkMicActivity()
    }

    private static func hasChannels(_ device: AudioDeviceID, scope: AudioObjectPropertyScope) -> Bool? {
        var address = AudioObjectPropertyAddress(
            mSelector: kAudioDevicePropertyStreamConfiguration,
            mScope: scope,
            mElement: kAudioObjectPropertyElementMain
        )
        var size: UInt32 = 0
        guard AudioObjectGetPropertyDataSize(device, &address, 0, nil, &size) == noErr else { return nil }
        guard size > 0 else { return false }
        let storage = UnsafeMutableRawPointer.allocate(byteCount: Int(size), alignment: MemoryLayout<AudioBufferList>.alignment)
        defer { storage.deallocate() }
        guard AudioObjectGetPropertyData(device, &address, 0, nil, &size, storage) == noErr else { return nil }
        let buffers = UnsafeMutableAudioBufferListPointer(storage.assumingMemoryBound(to: AudioBufferList.self))
        return buffers.contains { $0.mNumberChannels > 0 }
    }

    private var isMicActive: Bool {
        inputListeners.values.contains { listeners in
            listeners.contains { $0.running == true }
        }
    }

    private func checkMicActivity() {
        if isMicActive {
            resumeWorkItem?.cancel()
            resumeWorkItem = nil
            guard !lastMicActive, onsetWorkItem == nil else { return }
            // Require ~1.2s sustained mic use so brief Dictation/Siri/voice-command bursts do not interrupt focus.
            let item = DispatchWorkItem { [weak self] in
                guard let self else { return }
                self.onsetWorkItem = nil
                guard self.isMicActive, !self.lastMicActive else { return }
                self.lastMicActive = true
                self.onMicActiveChanged?(true)
            }
            onsetWorkItem = item
            DispatchQueue.main.asyncAfter(deadline: .now() + 1.2, execute: item)
        } else {
            onsetWorkItem?.cancel()
            onsetWorkItem = nil
            guard lastMicActive && resumeWorkItem == nil else { return }
            let item = DispatchWorkItem { [weak self] in
                guard let self else { return }
                self.resumeWorkItem = nil
                guard !self.isMicActive else { return }
                self.lastMicActive = false
                self.onMicActiveChanged?(false)
            }
            resumeWorkItem = item
            DispatchQueue.main.asyncAfter(deadline: .now() + 1.8, execute: item)
        }
    }
}
