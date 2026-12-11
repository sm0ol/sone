import CoreAudio
import Foundation

@MainActor
final class AudioRouteMonitor {
    private(set) var currentRoute = "auto"
    var onRouteChanged: ((_ previousRoute: String, _ newRoute: String) -> Void)?

    private typealias Block = @convention(block) (UInt32, UnsafePointer<AudioObjectPropertyAddress>) -> Void
    private typealias Registration = @convention(c) (
        AudioObjectID, UnsafePointer<AudioObjectPropertyAddress>, DispatchQueue?, @escaping Block
    ) -> OSStatus
    private static let addListener: Registration = AudioObjectAddPropertyListenerBlock
    private static let removeListener: Registration = AudioObjectRemovePropertyListenerBlock

    private let system = AudioObjectID(kAudioObjectSystemObject)
    private var defaultOutput = AudioObjectPropertyAddress(
        mSelector: kAudioHardwarePropertyDefaultOutputDevice,
        mScope: kAudioObjectPropertyScopeGlobal,
        mElement: kAudioObjectPropertyElementMain
    )
    private var dataSource = AudioObjectPropertyAddress(
        mSelector: kAudioDevicePropertyDataSource,
        mScope: kAudioObjectPropertyScopeOutput,
        mElement: kAudioObjectPropertyElementMain
    )
    private let transport = AudioObjectPropertyAddress(
        mSelector: kAudioDevicePropertyTransportType,
        mScope: kAudioObjectPropertyScopeGlobal,
        mElement: kAudioObjectPropertyElementMain
    )
    private let deviceNameAddress = AudioObjectPropertyAddress(
        mSelector: kAudioObjectPropertyName,
        mScope: kAudioObjectPropertyScopeGlobal,
        mElement: kAudioObjectPropertyElementMain
    )
    private var observingDefault = false
    private var observedDevice: AudioDeviceID?
    private lazy var listener: Block = { [weak self] _, _ in
        guard let self, self.observingDefault || self.observedDevice != nil else { return }
        self.refresh()
    }

    func start() {
        guard !observingDefault else { return }
        observingDefault = Self.addListener(system, &defaultOutput, .main, listener) == noErr
        refresh()
    }

    func stop() {
        if observingDefault {
            _ = Self.removeListener(system, &defaultOutput, .main, listener)
            observingDefault = false
        }
        observeDataSource(on: nil)
    }

    private func refresh() {
        let device = readUInt32(system, defaultOutput)
        observeDataSource(on: device)
        let route = routeKind(for: device)
        guard route != currentRoute else { return }
        let prev = currentRoute
        currentRoute = route
        onRouteChanged?(prev, route)
    }

    private func observeDataSource(on device: AudioDeviceID?) {
        guard device != observedDevice else { return }
        if let observedDevice {
            _ = Self.removeListener(observedDevice, &dataSource, .main, listener)
        }
        observedDevice = nil
        if let device, device != kAudioObjectUnknown, AudioObjectHasProperty(device, &dataSource),
           Self.addListener(device, &dataSource, .main, listener) == noErr {
            observedDevice = device
        }
    }

    private func routeKind(for device: AudioDeviceID?) -> String {
        guard let device, device != kAudioObjectUnknown, let type = readUInt32(device, transport) else { return "auto" }
        switch type {
        case kAudioDeviceTransportTypeBuiltIn:
            // The analog jack can switch to headphones ('hdpn') without changing device ID.
            return readUInt32(device, dataSource) == 0x6864706E ? "headphones" : "laptop"
        case kAudioDeviceTransportTypeBluetooth, kAudioDeviceTransportTypeBluetoothLE:
            let name = (readString(device, deviceNameAddress) ?? "").lowercased()
            if name.contains("speaker") || name.contains("soundbar") || name.contains("homepod") || name.contains("sonos") {
                return "external"
            }
            return "headphones"
        case kAudioDeviceTransportTypeUSB:
            // Distinguish USB display/desktop speakers from USB headsets & headphone DACs.
            let name = (readString(device, deviceNameAddress) ?? "").lowercased()
            if name.contains("display") || name.contains("monitor") || name.contains("speaker") || name.contains("studio display") || name.contains("soundbar") {
                return "external"
            }
            return "headphones"
        case kAudioDeviceTransportTypeAirPlay, kAudioDeviceTransportTypeHDMI, kAudioDeviceTransportTypeDisplayPort,
             kAudioDeviceTransportTypeThunderbolt, kAudioDeviceTransportTypeAVB, kAudioDeviceTransportTypeVirtual:
            return "external"
        default:
            return "auto"
        }
    }

    private func readUInt32(_ object: AudioObjectID, _ address: AudioObjectPropertyAddress) -> UInt32? {
        var address = address
        var value: UInt32 = 0
        var size = UInt32(MemoryLayout.size(ofValue: value))
        guard AudioObjectGetPropertyData(object, &address, 0, nil, &size, &value) == noErr else { return nil }
        return value
    }

    private func readString(_ object: AudioObjectID, _ address: AudioObjectPropertyAddress) -> String? {
        var address = address
        var cfStr: Unmanaged<CFString>?
        var size = UInt32(MemoryLayout<Unmanaged<CFString>?>.size)
        guard AudioObjectGetPropertyData(object, &address, 0, nil, &size, &cfStr) == noErr,
              let value = cfStr?.takeRetainedValue() else { return nil }
        return value as String
    }
}
