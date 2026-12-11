import Carbon
import Foundation

/// Registers a system-wide macOS hotkey (`⌃⌥Space`) via Carbon EventHotKey,
/// avoiding collisions with Apple's built-in Spotlight (`⌘Space`) and Finder Search (`⌥⌘Space`).
@MainActor
final class GlobalHotkeyManager {
    static let shortcutDisplay = "⌃⌥Space"

    private var hotKeyRef: EventHotKeyRef?
    private var eventHandlerRef: EventHandlerRef?
    private var handler: (() -> Void)?
    private(set) var isRegistered: Bool = false

    private static weak var sharedInstance: GlobalHotkeyManager?

    func registerTogglePlay(_ action: @escaping () -> Void) {
        unregister()
        handler = action
        Self.sharedInstance = self

        var eventSpec = EventTypeSpec(
            eventClass: OSType(kEventClassKeyboard),
            eventKind: UInt32(kEventHotKeyPressed)
        )

        let status = InstallEventHandler(
            GetApplicationEventTarget(),
            { _, _, _ -> OSStatus in
                Task { @MainActor in
                    GlobalHotkeyManager.sharedInstance?.handler?()
                }
                return noErr
            },
            1,
            &eventSpec,
            nil,
            &eventHandlerRef
        )

        guard status == noErr else { return }

        // 'SONE' signature = 0x534F4E45
        let hotKeyID = EventHotKeyID(signature: OSType(0x534F4E45), id: UInt32(1))
        let modifiers = UInt32(controlKey | optionKey)
        let keyCode = UInt32(kVK_Space)

        let regStatus = RegisterEventHotKey(
            keyCode,
            modifiers,
            hotKeyID,
            GetApplicationEventTarget(),
            0,
            &hotKeyRef
        )
        isRegistered = (regStatus == noErr)
        if !isRegistered {
            NSLog("Sone: Failed to register global hotkey %@ (OSStatus %d)", Self.shortcutDisplay, regStatus)
        }
    }

    func unregister() {
        if let ref = hotKeyRef {
            UnregisterEventHotKey(ref)
            hotKeyRef = nil
        }
        if let handlerRef = eventHandlerRef {
            RemoveEventHandler(handlerRef)
            eventHandlerRef = nil
        }
        isRegistered = false
        handler = nil
    }
}
