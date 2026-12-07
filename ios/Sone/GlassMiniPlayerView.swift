import AVKit
import UIKit

/// Native iOS 26/27 Liquid Glass UITabAccessory mini-player docked above the floating
/// tab bar on the Lab and Seals tabs. Uses continuous width-driven crossfading so
/// AirPlay & Skip dissolve smoothly BEFORE the pill shrinks to inline width (zero icon stacking).
@MainActor
final class GlassMiniPlayerView: UIView {
    var onTogglePlay: (() -> Void)?
    var onNextVariation: (() -> Void)?
    var onTapOpenHome: (() -> Void)?

    private let statusDot = UIView()
    private let titleLabel = UILabel()
    private let subtitleLabel = UILabel()
    private let routePicker = AVRoutePickerView()
    private let nextButton = UIButton(type: .system)
    private let playButton = UIButton(type: .system)

    private var dotLeadingConstraint: NSLayoutConstraint!
    private var playTrailingConstraint: NSLayoutConstraint!
    private var titleCenterYConstraint: NSLayoutConstraint!
    private var titleTopYConstraint: NSLayoutConstraint!
    private var textTrailingToPlayConstraint: NSLayoutConstraint!
    private var textTrailingToExtrasConstraint: NSLayoutConstraint!
    private var nextWidthConstraint: NSLayoutConstraint!
    private var nextTrailingConstraint: NSLayoutConstraint!
    private var routeWidthConstraint: NSLayoutConstraint!
    private var routeTrailingConstraint: NSLayoutConstraint!

    private var isCurrentlyPure = false
    private var lastIsPlaying = false
    private let symbolConfig = UIImage.SymbolConfiguration(pointSize: 15, weight: .semibold)
    private var lastAppliedCompact: Bool?

    override init(frame: CGRect) {
        super.init(frame: frame)
        setupView()
        if #available(iOS 26.0, *) {
            registerForTraitChanges([UITraitTabAccessoryEnvironment.self]) { (self: GlassMiniPlayerView, _) in
                self.syncLayoutForCurrentGeometry(animated: true)
            }
        }
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        syncLayoutForCurrentGeometry(animated: false)
    }

    private func setupView() {
        backgroundColor = .clear
        clipsToBounds = true

        statusDot.translatesAutoresizingMaskIntoConstraints = false
        statusDot.layer.cornerRadius = 4

        titleLabel.translatesAutoresizingMaskIntoConstraints = false
        titleLabel.font = UIFont(name: "Georgia-Bold", size: 15) ?? UIFont.systemFont(ofSize: 15, weight: .semibold)
        titleLabel.text = "Steady"
        titleLabel.lineBreakMode = .byTruncatingTail
        titleLabel.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)

        subtitleLabel.translatesAutoresizingMaskIntoConstraints = false
        subtitleLabel.font = UIFont.monospacedSystemFont(ofSize: 11.5, weight: .regular)
        subtitleLabel.text = "Deep sustained work"
        subtitleLabel.lineBreakMode = .byTruncatingTail
        subtitleLabel.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)

        playButton.translatesAutoresizingMaskIntoConstraints = false
        playButton.setImage(UIImage(systemName: "play.fill", withConfiguration: symbolConfig), for: .normal)
        playButton.accessibilityLabel = "Play or pause Sone"
        playButton.addTarget(self, action: #selector(handlePlayPause), for: .touchUpInside)

        nextButton.translatesAutoresizingMaskIntoConstraints = false
        nextButton.setImage(UIImage(systemName: "forward.end.fill", withConfiguration: symbolConfig), for: .normal)
        nextButton.accessibilityLabel = "Next musical variation"
        nextButton.addTarget(self, action: #selector(handleNext), for: .touchUpInside)

        routePicker.translatesAutoresizingMaskIntoConstraints = false
        routePicker.prioritizesVideoDevices = false

        addSubview(statusDot)
        addSubview(titleLabel)
        addSubview(subtitleLabel)
        addSubview(routePicker)
        addSubview(nextButton)
        addSubview(playButton)

        let tapGesture = UITapGestureRecognizer(target: self, action: #selector(handleBackgroundTap(_:)))
        tapGesture.cancelsTouchesInView = false
        addGestureRecognizer(tapGesture)

        dotLeadingConstraint = statusDot.leadingAnchor.constraint(equalTo: leadingAnchor, constant: 16)
        playTrailingConstraint = playButton.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -14)

        titleCenterYConstraint = titleLabel.centerYAnchor.constraint(equalTo: centerYAnchor)
        titleTopYConstraint = titleLabel.centerYAnchor.constraint(equalTo: centerYAnchor, constant: -7.5)

        nextWidthConstraint = nextButton.widthAnchor.constraint(equalToConstant: 32)
        nextTrailingConstraint = nextButton.trailingAnchor.constraint(equalTo: playButton.leadingAnchor, constant: -6)

        routeWidthConstraint = routePicker.widthAnchor.constraint(equalToConstant: 30)
        routeTrailingConstraint = routePicker.trailingAnchor.constraint(equalTo: nextButton.leadingAnchor, constant: -6)

        textTrailingToExtrasConstraint = titleLabel.trailingAnchor.constraint(lessThanOrEqualTo: routePicker.leadingAnchor, constant: -10)
        textTrailingToPlayConstraint = titleLabel.trailingAnchor.constraint(lessThanOrEqualTo: playButton.leadingAnchor, constant: -10)
        textTrailingToPlayConstraint.isActive = false

        NSLayoutConstraint.activate([
            dotLeadingConstraint,
            statusDot.centerYAnchor.constraint(equalTo: centerYAnchor),
            statusDot.widthAnchor.constraint(equalToConstant: 8),
            statusDot.heightAnchor.constraint(equalToConstant: 8),

            titleLabel.leadingAnchor.constraint(equalTo: statusDot.trailingAnchor, constant: 10),
            titleTopYConstraint,
            textTrailingToExtrasConstraint,

            subtitleLabel.leadingAnchor.constraint(equalTo: titleLabel.leadingAnchor),
            subtitleLabel.topAnchor.constraint(equalTo: titleLabel.bottomAnchor, constant: 1),
            subtitleLabel.trailingAnchor.constraint(lessThanOrEqualTo: routePicker.leadingAnchor, constant: -10),

            playTrailingConstraint,
            playButton.centerYAnchor.constraint(equalTo: centerYAnchor),
            playButton.widthAnchor.constraint(equalToConstant: 34),
            playButton.heightAnchor.constraint(equalToConstant: 34),

            nextTrailingConstraint,
            nextButton.centerYAnchor.constraint(equalTo: centerYAnchor),
            nextWidthConstraint,
            nextButton.heightAnchor.constraint(equalToConstant: 32),

            routeTrailingConstraint,
            routePicker.centerYAnchor.constraint(equalTo: centerYAnchor),
            routeWidthConstraint,
            routePicker.heightAnchor.constraint(equalToConstant: 30),
        ])
    }

    func update(state: SoneState) {
        let inkColor = UIColor(soneHex: state.inkHex)
        // Use warm vermilion-rust on Moonlit slate-blue for rich ember contrast; forest pine in daylight
        let activeAccent = state.isDarkSky
            ? UIColor(soneHex: state.rustHex)
            : UIColor(soneHex: state.accentHex)

        isCurrentlyPure = (state.mode == "pure")

        titleLabel.text = state.modeName
        titleLabel.textColor = inkColor

        if !state.isLiveStream && !state.formattedTime.isEmpty {
            let phase = state.timerMode == "pomodoro"
                ? (state.timerPhase == "break" ? "Break" : "Pomodoro")
                : "Session"
            subtitleLabel.text = "\(phase)  \(state.formattedTime)"
        } else {
            subtitleLabel.text = state.modeCue
        }
        subtitleLabel.textColor = inkColor.withAlphaComponent(0.72)

        statusDot.backgroundColor = state.isPlaying ? activeAccent : inkColor.withAlphaComponent(0.32)
        routePicker.tintColor = inkColor.withAlphaComponent(0.80)
        routePicker.activeTintColor = activeAccent
        nextButton.tintColor = inkColor.withAlphaComponent(0.80)
        playButton.tintColor = state.isPlaying ? activeAccent : inkColor

        if state.isPlaying != lastIsPlaying {
            lastIsPlaying = state.isPlaying
            let playIconName = state.isPlaying ? "pause.fill" : "play.fill"
            playButton.setImage(UIImage(systemName: playIconName, withConfiguration: symbolConfig), for: .normal)
        }

        syncLayoutForCurrentGeometry(animated: false)
    }

    private func syncLayoutForCurrentGeometry(animated: Bool) {
        var isInlineTrait = false
        if #available(iOS 26.0, *) {
            isInlineTrait = (traitCollection.tabAccessoryEnvironment == .inline)
        }

        let width = bounds.width
        // Continuous width-driven visibility: extras fade smoothly to 0 BEFORE the pill
        // narrows past 255pt, so Play, Skip, and AirPlay never collide or stack!
        let extrasProgress: CGFloat
        if isInlineTrait {
            extrasProgress = 0
        } else if width > 0 {
            extrasProgress = min(1, max(0, (width - 250) / 52))
        } else {
            extrasProgress = 1
        }

        let compact = isInlineTrait || (width > 0 && width < 258)
        let showNext = !compact && !isCurrentlyPure
        let showRoute = !compact

        let applyChanges = {
            self.dotLeadingConstraint.constant = compact ? 13 : 16
            self.playTrailingConstraint.constant = compact ? -10 : -14

            self.titleTopYConstraint.isActive = !compact
            self.titleCenterYConstraint.isActive = compact

            self.textTrailingToExtrasConstraint.isActive = !compact
            self.textTrailingToPlayConstraint.isActive = compact

            self.nextWidthConstraint.constant = showNext ? 32 : 0
            self.nextTrailingConstraint.constant = showNext ? -6 : 0

            self.routeWidthConstraint.constant = showRoute ? 30 : 0
            self.routeTrailingConstraint.constant = showRoute ? -6 : 0

            self.subtitleLabel.alpha = extrasProgress
            self.routePicker.alpha = showRoute ? extrasProgress : 0
            self.nextButton.alpha = showNext ? extrasProgress : 0

            self.routePicker.isUserInteractionEnabled = showRoute && extrasProgress > 0.5
            self.nextButton.isUserInteractionEnabled = showNext && extrasProgress > 0.5
        }

        if animated && lastAppliedCompact != compact {
            lastAppliedCompact = compact
            UIView.animate(
                withDuration: 0.22,
                delay: 0,
                options: [.curveEaseInOut, .beginFromCurrentState, .allowUserInteraction]
            ) {
                applyChanges()
                self.layoutIfNeeded()
            }
        } else {
            lastAppliedCompact = compact
            applyChanges()
        }
    }

    @objc private func handlePlayPause() {
        onTogglePlay?()
    }

    @objc private func handleNext() {
        onNextVariation?()
    }

    @objc private func handleBackgroundTap(_ gesture: UITapGestureRecognizer) {
        let pt = gesture.location(in: self)
        if playButton.frame.insetBy(dx: -8, dy: -8).contains(pt) { return }
        if nextButton.alpha > 0.2 && nextButton.frame.insetBy(dx: -6, dy: -8).contains(pt) { return }
        if routePicker.alpha > 0.2 && routePicker.frame.insetBy(dx: -6, dy: -8).contains(pt) { return }
        onTapOpenHome?()
    }
}
