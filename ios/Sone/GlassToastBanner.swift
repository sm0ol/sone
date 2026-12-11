import UIKit

/// Floating native Apple Liquid Glass toast capsule positioned cleanly below the Dynamic Island.
/// Supports swipe-up / tap dismissal, 2-line wrap, VoiceOver announcements, and smooth replacement.
@MainActor
final class GlassToastBanner: NSObject {
    private weak var hostView: UIView?
    private var activeToastView: UIView?
    private var dismissWorkItem: DispatchWorkItem?

    private static var monoFont: UIFont {
        UIFont(name: "CourierPrime-Regular", size: 12.5)
            ?? UIFont.monospacedSystemFont(ofSize: 12.5, weight: .medium)
    }

    init(hostView: UIView) {
        self.hostView = hostView
        super.init()
    }

    func show(message: String, inkHex: String, accentHex: String, rustHex: String) {
        guard let hostView else { return }

        dismissWorkItem?.cancel()
        if let previous = activeToastView {
            activeToastView = nil
            dismissToastView(previous, duration: 0.16)
        }

        let effect: UIVisualEffect
        if #available(iOS 26.0, *) {
            let glass = UIGlassEffect(style: .regular)
            glass.isInteractive = false
            effect = glass
        } else {
            effect = UIBlurEffect(style: .systemUltraThinMaterial)
        }

        let capsule = UIVisualEffectView(effect: effect)
        capsule.translatesAutoresizingMaskIntoConstraints = false
        capsule.clipsToBounds = true
        capsule.layer.cornerRadius = 18
        capsule.layer.cornerCurve = .continuous
        capsule.isUserInteractionEnabled = true
        capsule.alpha = 0
        capsule.transform = CGAffineTransform(translationX: 0, y: -14).scaledBy(x: 0.94, y: 0.94)

        let swipeUp = UISwipeGestureRecognizer(target: self, action: #selector(handleDismissGesture(_:)))
        swipeUp.direction = .up
        capsule.addGestureRecognizer(swipeUp)

        let tap = UITapGestureRecognizer(target: self, action: #selector(handleDismissGesture(_:)))
        capsule.addGestureRecognizer(tap)

        let lower = message.lowercased()
        let isWarning = lower.contains("error") || lower.contains("failed") || lower.contains("disconnect") || lower.contains("removed")
        let dotHex = isWarning ? rustHex : accentHex

        let dot = UIView()
        dot.translatesAutoresizingMaskIntoConstraints = false
        dot.backgroundColor = UIColor(soneHex: dotHex)
        dot.layer.cornerRadius = 3
        dot.widthAnchor.constraint(equalToConstant: 6).isActive = true
        dot.heightAnchor.constraint(equalToConstant: 6).isActive = true

        let label = UILabel()
        label.translatesAutoresizingMaskIntoConstraints = false
        label.text = message
        label.font = Self.monoFont
        label.textColor = UIColor(soneHex: inkHex)
        label.numberOfLines = 2
        label.lineBreakMode = .byTruncatingTail

        let stack = UIStackView(arrangedSubviews: [dot, label])
        stack.translatesAutoresizingMaskIntoConstraints = false
        stack.axis = .horizontal
        stack.alignment = .center
        stack.spacing = 8

        capsule.contentView.addSubview(stack)
        hostView.addSubview(capsule)

        NSLayoutConstraint.activate([
            stack.leadingAnchor.constraint(equalTo: capsule.contentView.leadingAnchor, constant: 14),
            stack.trailingAnchor.constraint(equalTo: capsule.contentView.trailingAnchor, constant: -14),
            stack.topAnchor.constraint(equalTo: capsule.contentView.topAnchor, constant: 9),
            stack.bottomAnchor.constraint(equalTo: capsule.contentView.bottomAnchor, constant: -9),

            capsule.centerXAnchor.constraint(equalTo: hostView.centerXAnchor),
            capsule.topAnchor.constraint(equalTo: hostView.safeAreaLayoutGuide.topAnchor, constant: 10),
            capsule.widthAnchor.constraint(lessThanOrEqualTo: hostView.widthAnchor, constant: -32),
            capsule.heightAnchor.constraint(greaterThanOrEqualToConstant: 36),
        ])

        activeToastView = capsule
        UIAccessibility.post(notification: .announcement, argument: message)

        UIView.animate(
            withDuration: 0.36,
            delay: 0,
            usingSpringWithDamping: 0.82,
            initialSpringVelocity: 0.4,
            options: [.allowUserInteraction, .beginFromCurrentState]
        ) {
            capsule.alpha = 1
            capsule.transform = .identity
        }

        let item = DispatchWorkItem { [weak self, weak capsule] in
            guard let self, let capsule, self.activeToastView === capsule else { return }
            self.activeToastView = nil
            self.dismissToastView(capsule, duration: 0.26)
        }
        dismissWorkItem = item
        DispatchQueue.main.asyncAfter(deadline: .now() + 2.4, execute: item)
    }

    @objc private func handleDismissGesture(_ gesture: UIGestureRecognizer) {
        guard let view = gesture.view else { return }
        dismissWorkItem?.cancel()
        if activeToastView === view {
            activeToastView = nil
        }
        dismissToastView(view, duration: 0.18)
    }

    private func dismissToastView(_ view: UIView, duration: TimeInterval) {
        UIView.animate(
            withDuration: duration,
            delay: 0,
            options: [.curveEaseIn, .allowUserInteraction]
        ) {
            view.alpha = 0
            view.transform = CGAffineTransform(translationX: 0, y: -12).scaledBy(x: 0.96, y: 0.96)
        } completion: { _ in
            view.removeFromSuperview()
        }
    }
}
