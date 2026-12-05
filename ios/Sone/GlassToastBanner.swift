import UIKit

/// Floating native Apple Liquid Glass toast capsule positioned cleanly below the Dynamic Island.
/// Replaces HTML toast cards on iOS so feedback feels genuinely native over Sone's cotton paper.
@MainActor
final class GlassToastBanner {
    private weak var hostView: UIView?
    private var activeToastView: UIView?
    private var dismissWorkItem: DispatchWorkItem?

    init(hostView: UIView) {
        self.hostView = hostView
    }

    func show(message: String, inkHex: String, rustHex: String) {
        guard let hostView else { return }

        dismissWorkItem?.cancel()
        activeToastView?.removeFromSuperview()
        activeToastView = nil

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
        capsule.isUserInteractionEnabled = false
        capsule.alpha = 0
        capsule.transform = CGAffineTransform(translationX: 0, y: -14).scaledBy(x: 0.94, y: 0.94)

        let dot = UIView()
        dot.translatesAutoresizingMaskIntoConstraints = false
        dot.backgroundColor = UIColor(soneHex: rustHex)
        dot.layer.cornerRadius = 3
        dot.widthAnchor.constraint(equalToConstant: 6).isActive = true
        dot.heightAnchor.constraint(equalToConstant: 6).isActive = true

        let label = UILabel()
        label.translatesAutoresizingMaskIntoConstraints = false
        label.text = message
        label.font = UIFont.monospacedSystemFont(ofSize: 12.5, weight: .medium)
        label.textColor = UIColor(soneHex: inkHex)
        label.numberOfLines = 1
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
            UIView.animate(
                withDuration: 0.26,
                delay: 0,
                options: [.curveEaseIn, .allowUserInteraction]
            ) {
                capsule.alpha = 0
                capsule.transform = CGAffineTransform(translationX: 0, y: -10).scaledBy(x: 0.96, y: 0.96)
            } completion: { _ in
                capsule.removeFromSuperview()
                if self.activeToastView === capsule {
                    self.activeToastView = nil
                }
            }
        }
        dismissWorkItem = item
        DispatchQueue.main.asyncAfter(deadline: .now() + 2.3, execute: item)
    }
}
