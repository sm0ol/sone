import AVKit
import UIKit

/// Native iOS 26/27 Liquid Glass UITabAccessory mini-player docked above the floating
/// tab bar on the Lab and Seals tabs. Gives 1-tap Play/Pause, Next Variation, and native AirPlay.
@MainActor
final class GlassMiniPlayerView: UIView {
    var onTogglePlay: (() -> Void)?
    var onNextVariation: (() -> Void)?

    private let statusDot = UIView()
    private let titleLabel = UILabel()
    private let subtitleLabel = UILabel()
    private let textStack = UIStackView()
    private let routePicker = AVRoutePickerView()
    private let nextButton = UIButton(type: .system)
    private let playButton = UIButton(type: .system)
    private let rootStack = UIStackView()

    private var isCurrentlyPure = false

    override init(frame: CGRect) {
        super.init(frame: frame)
        setupView()
        if #available(iOS 26.0, *) {
            registerForTraitChanges([UITraitTabAccessoryEnvironment.self]) { (self: GlassMiniPlayerView, _) in
                self.updateAccessoryLayout()
            }
        }
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    private func setupView() {
        backgroundColor = .clear

        statusDot.translatesAutoresizingMaskIntoConstraints = false
        statusDot.layer.cornerRadius = 4
        statusDot.widthAnchor.constraint(equalToConstant: 8).isActive = true
        statusDot.heightAnchor.constraint(equalToConstant: 8).isActive = true

        titleLabel.font = UIFont(name: "Georgia-Bold", size: 15) ?? UIFont.systemFont(ofSize: 15, weight: .semibold)
        titleLabel.text = "Steady"
        titleLabel.lineBreakMode = .byTruncatingTail

        subtitleLabel.font = UIFont.monospacedSystemFont(ofSize: 11.5, weight: .regular)
        subtitleLabel.text = "Deep sustained work"
        subtitleLabel.lineBreakMode = .byTruncatingTail

        textStack.axis = .vertical
        textStack.spacing = 1
        textStack.alignment = .leading
        textStack.addArrangedSubview(titleLabel)
        textStack.addArrangedSubview(subtitleLabel)
        textStack.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)

        routePicker.translatesAutoresizingMaskIntoConstraints = false
        routePicker.prioritizesVideoDevices = false
        routePicker.widthAnchor.constraint(equalToConstant: 30).isActive = true
        routePicker.heightAnchor.constraint(equalToConstant: 30).isActive = true

        let symbolConfig = UIImage.SymbolConfiguration(pointSize: 15, weight: .semibold)

        nextButton.translatesAutoresizingMaskIntoConstraints = false
        nextButton.setImage(UIImage(systemName: "forward.end.fill", withConfiguration: symbolConfig), for: .normal)
        nextButton.accessibilityLabel = "Next musical variation"
        nextButton.widthAnchor.constraint(equalToConstant: 32).isActive = true
        nextButton.heightAnchor.constraint(equalToConstant: 32).isActive = true
        nextButton.addTarget(self, action: #selector(handleNext), for: .touchUpInside)

        playButton.translatesAutoresizingMaskIntoConstraints = false
        playButton.setImage(UIImage(systemName: "play.fill", withConfiguration: symbolConfig), for: .normal)
        playButton.accessibilityLabel = "Play or pause Sone"
        playButton.widthAnchor.constraint(equalToConstant: 34).isActive = true
        playButton.heightAnchor.constraint(equalToConstant: 34).isActive = true
        playButton.addTarget(self, action: #selector(handlePlayPause), for: .touchUpInside)

        rootStack.translatesAutoresizingMaskIntoConstraints = false
        rootStack.axis = .horizontal
        rootStack.alignment = .center
        rootStack.spacing = 10
        rootStack.addArrangedSubview(statusDot)
        rootStack.addArrangedSubview(textStack)
        rootStack.addArrangedSubview(routePicker)
        rootStack.addArrangedSubview(nextButton)
        rootStack.addArrangedSubview(playButton)

        addSubview(rootStack)
        NSLayoutConstraint.activate([
            rootStack.leadingAnchor.constraint(equalTo: leadingAnchor, constant: 16),
            rootStack.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -14),
            rootStack.topAnchor.constraint(equalTo: topAnchor, constant: 6),
            rootStack.bottomAnchor.constraint(equalTo: bottomAnchor, constant: -6),
        ])
    }

    func update(state: SoneState) {
        let inkColor = UIColor(soneHex: state.inkHex)
        let accentColor = UIColor(soneHex: state.accentHex)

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
        subtitleLabel.textColor = inkColor.withAlphaComponent(0.65)

        statusDot.backgroundColor = state.isPlaying ? accentColor : inkColor.withAlphaComponent(0.28)
        routePicker.tintColor = inkColor.withAlphaComponent(0.76)
        routePicker.activeTintColor = accentColor
        nextButton.tintColor = inkColor.withAlphaComponent(0.76)
        playButton.tintColor = state.isPlaying ? accentColor : inkColor

        let symbolConfig = UIImage.SymbolConfiguration(pointSize: 15, weight: .semibold)
        let playIconName = state.isPlaying ? "pause.fill" : "play.fill"
        playButton.setImage(UIImage(systemName: playIconName, withConfiguration: symbolConfig), for: .normal)

        updateAccessoryLayout()
    }

    private func updateAccessoryLayout() {
        var isInline = false
        if #available(iOS 26.0, *) {
            isInline = (traitCollection.tabAccessoryEnvironment == .inline)
        }
        subtitleLabel.isHidden = isInline
        routePicker.isHidden = isInline
        nextButton.isHidden = isInline || isCurrentlyPure
    }

    @objc private func handlePlayPause() {
        onTogglePlay?()
    }

    @objc private func handleNext() {
        onNextVariation?()
    }
}
