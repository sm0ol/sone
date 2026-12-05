import UIKit

/// Watchmaker-grade tactile haptic feedback for Sone's dials, faders, Play Seal, and session stamps.
@MainActor
final class HapticBridge {
    private let selectionGenerator = UISelectionFeedbackGenerator()
    private let lightImpact = UIImpactFeedbackGenerator(style: .light)
    private let mediumImpact = UIImpactFeedbackGenerator(style: .medium)
    private let notificationGenerator = UINotificationFeedbackGenerator()

    private var lastTickTimestamp: TimeInterval = 0

    init() {
        selectionGenerator.prepare()
        lightImpact.prepare()
        mediumImpact.prepare()
    }

    func trigger(_ kind: String) {
        switch kind {
        case "tick":
            let now = ProcessInfo.processInfo.systemUptime
            guard now - lastTickTimestamp >= 0.024 else { return }
            lastTickTimestamp = now
            selectionGenerator.selectionChanged()
            selectionGenerator.prepare()
        case "tap":
            lightImpact.impactOccurred(intensity: 0.72)
            lightImpact.prepare()
        case "seal":
            mediumImpact.impactOccurred(intensity: 0.82)
            mediumImpact.prepare()
        case "success":
            notificationGenerator.notificationOccurred(.success)
            notificationGenerator.prepare()
        default:
            break
        }
    }
}
