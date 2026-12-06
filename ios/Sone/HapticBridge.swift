import UIKit

/// Watchmaker-grade tactile haptic feedback for Sone's dials, faders, Play Seal, and session stamps.
@MainActor
final class HapticBridge {
    private let selectionGenerator = UISelectionFeedbackGenerator()
    private let softImpact = UIImpactFeedbackGenerator(style: .soft)
    private let rigidImpact = UIImpactFeedbackGenerator(style: .rigid)
    private let lightImpact = UIImpactFeedbackGenerator(style: .light)
    private let mediumImpact = UIImpactFeedbackGenerator(style: .medium)
    private let notificationGenerator = UINotificationFeedbackGenerator()

    private var lastTickTimestamp: TimeInterval = 0

    init() {
        selectionGenerator.prepare()
        softImpact.prepare()
        rigidImpact.prepare()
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
        case "detent":
            rigidImpact.impactOccurred(intensity: 0.54)
            rigidImpact.prepare()
        case "tab":
            softImpact.impactOccurred(intensity: 0.62)
            softImpact.prepare()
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
