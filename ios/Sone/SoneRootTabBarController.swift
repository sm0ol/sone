import UIKit
import WebKit
import WidgetKit

/// Hand-crafted Acoustic Print vector template icons (`25x25pt`, `.alwaysTemplate`)
/// so iOS 26/27 Liquid Glass renders Sone's own emblems in exact pine/rust/carbon ink.
@MainActor
private enum SoneTabIcons {
    private static let canvasSize = CGSize(width: 25, height: 25)

    static func home(selected: Bool) -> UIImage {
        render { ctx in
            let lineWidth: CGFloat = selected ? 1.85 : 1.5
            ctx.setStrokeColor(UIColor.black.cgColor)
            ctx.setFillColor(UIColor.black.cgColor)
            ctx.setLineCap(.round)
            ctx.setLineJoin(.round)

            // Delicate broken outer compass ring (matching SoneMark)
            ctx.setLineWidth(selected ? 1.35 : 1.1)
            let ring = UIBezierPath(
                arcCenter: CGPoint(x: 12.5, y: 12.5),
                radius: 9.8,
                startAngle: -.pi * 0.36,
                endAngle: .pi * 1.46,
                clockwise: true
            )
            ring.lineCapStyle = .round
            ring.lineWidth = selected ? 1.35 : 1.1
            ring.stroke()

            // Zenith dot at 12 o'clock
            let dotR: CGFloat = selected ? 1.55 : 1.15
            ctx.fillEllipse(in: CGRect(x: 12.5 - dotR, y: 2.7 - dotR, width: dotR * 2, height: dotR * 2))

            // Signature damped sine wave bisecting the emblem
            let wave = UIBezierPath()
            wave.move(to: CGPoint(x: 4.5, y: 12.6))
            wave.addCurve(
                to: CGPoint(x: 9.6, y: 12.5),
                controlPoint1: CGPoint(x: 6.1, y: 7.4),
                controlPoint2: CGPoint(x: 8.0, y: 7.4)
            )
            wave.addCurve(
                to: CGPoint(x: 15.2, y: 12.5),
                controlPoint1: CGPoint(x: 11.2, y: 17.8),
                controlPoint2: CGPoint(x: 13.6, y: 17.8)
            )
            wave.addCurve(
                to: CGPoint(x: 20.5, y: 12.4),
                controlPoint1: CGPoint(x: 16.8, y: 8.6),
                controlPoint2: CGPoint(x: 18.8, y: 9.2)
            )
            wave.lineWidth = lineWidth
            wave.lineCapStyle = .round
            wave.lineJoinStyle = .round
            wave.stroke()
        }
    }

    static func lab(selected: Bool) -> UIImage {
        render { ctx in
            let strokeW: CGFloat = selected ? 1.75 : 1.45
            ctx.setStrokeColor(UIColor.black.cgColor)
            ctx.setFillColor(UIColor.black.cgColor)
            ctx.setLineCap(.round)
            ctx.setLineJoin(.round)

            // Conical Erlenmeyer flask body (matching LabFlaskGlyph)
            let body = UIBezierPath()
            body.move(to: CGPoint(x: 10.3, y: 3.4))
            body.addLine(to: CGPoint(x: 10.3, y: 8.7))
            body.addLine(to: CGPoint(x: 4.9, y: 18.7))
            body.addQuadCurve(to: CGPoint(x: 6.7, y: 21.4), controlPoint: CGPoint(x: 4.1, y: 20.8))
            body.addLine(to: CGPoint(x: 18.3, y: 21.4))
            body.addQuadCurve(to: CGPoint(x: 20.1, y: 18.7), controlPoint: CGPoint(x: 20.9, y: 20.8))
            body.addLine(to: CGPoint(x: 14.7, y: 8.7))
            body.addLine(to: CGPoint(x: 14.7, y: 3.4))

            if selected {
                // Soft interior liquid meniscus wash when selected
                ctx.saveGState()
                body.addClip()
                let fillWave = UIBezierPath()
                fillWave.move(to: CGPoint(x: 3.5, y: 15.2))
                fillWave.addCurve(
                    to: CGPoint(x: 12.5, y: 15.2),
                    controlPoint1: CGPoint(x: 6.5, y: 13.4),
                    controlPoint2: CGPoint(x: 9.5, y: 17.0)
                )
                fillWave.addCurve(
                    to: CGPoint(x: 21.5, y: 15.2),
                    controlPoint1: CGPoint(x: 15.5, y: 13.4),
                    controlPoint2: CGPoint(x: 18.5, y: 16.4)
                )
                fillWave.addLine(to: CGPoint(x: 22.0, y: 22.5))
                fillWave.addLine(to: CGPoint(x: 3.0, y: 22.5))
                fillWave.close()
                UIColor.black.withAlphaComponent(0.28).setFill()
                fillWave.fill()
                ctx.restoreGState()
            }

            // Sine liquid meniscus inside bulb
            let meniscus = UIBezierPath()
            meniscus.move(to: CGPoint(x: 7.3, y: 15.3))
            meniscus.addCurve(
                to: CGPoint(x: 12.5, y: 15.3),
                controlPoint1: CGPoint(x: 9.0, y: 13.7),
                controlPoint2: CGPoint(x: 10.8, y: 16.9)
            )
            meniscus.addCurve(
                to: CGPoint(x: 17.7, y: 15.3),
                controlPoint1: CGPoint(x: 14.2, y: 13.7),
                controlPoint2: CGPoint(x: 16.0, y: 16.6)
            )
            meniscus.lineWidth = selected ? 1.5 : 1.25
            meniscus.lineCapStyle = .round
            meniscus.stroke()

            // Flared lip
            let lip = UIBezierPath()
            lip.move(to: CGPoint(x: 8.8, y: 3.4))
            lip.addLine(to: CGPoint(x: 16.2, y: 3.4))
            lip.lineWidth = strokeW
            lip.lineCapStyle = .round
            lip.stroke()

            body.lineWidth = strokeW
            body.lineCapStyle = .round
            body.lineJoinStyle = .round
            body.stroke()
        }
    }

    static func seals(selected: Bool) -> UIImage {
        render { ctx in
            let strokeW: CGFloat = selected ? 1.85 : 1.5
            ctx.setStrokeColor(UIColor.black.cgColor)
            ctx.setFillColor(UIColor.black.cgColor)
            ctx.setLineCap(.round)
            ctx.setLineJoin(.round)

            // Carved broken Hanko stamp outer ring (2 subtle dry-ink gaps)
            let arc1 = UIBezierPath(
                arcCenter: CGPoint(x: 12.5, y: 12.5),
                radius: 9.5,
                startAngle: -.pi * 0.44,
                endAngle: .pi * 0.62,
                clockwise: true
            )
            arc1.lineWidth = strokeW
            arc1.lineCapStyle = .round
            arc1.stroke()

            let arc2 = UIBezierPath(
                arcCenter: CGPoint(x: 12.5, y: 12.5),
                radius: 9.5,
                startAngle: .pi * 0.80,
                endAngle: .pi * 1.42,
                clockwise: true
            )
            arc2.lineWidth = strokeW
            arc2.lineCapStyle = .round
            arc2.stroke()

            // Inner acoustic seal wave bisecting the stamp
            let wave = UIBezierPath()
            wave.move(to: CGPoint(x: 6.0, y: 12.8))
            wave.addCurve(
                to: CGPoint(x: 12.5, y: 12.5),
                controlPoint1: CGPoint(x: 8.2, y: 8.6),
                controlPoint2: CGPoint(x: 10.6, y: 8.6)
            )
            wave.addCurve(
                to: CGPoint(x: 19.0, y: 12.2),
                controlPoint1: CGPoint(x: 14.4, y: 16.4),
                controlPoint2: CGPoint(x: 16.8, y: 16.4)
            )
            wave.lineWidth = selected ? 1.65 : 1.35
            wave.lineCapStyle = .round
            wave.stroke()

            // Upper carved duration pip + bottom micro bar
            let pipR: CGFloat = selected ? 1.55 : 1.15
            ctx.fillEllipse(in: CGRect(x: 12.5 - pipR, y: 7.2 - pipR, width: pipR * 2, height: pipR * 2))

            let mark = UIBezierPath()
            mark.move(to: CGPoint(x: 10.4, y: 17.8))
            mark.addLine(to: CGPoint(x: 14.6, y: 17.8))
            mark.lineWidth = selected ? 1.55 : 1.2
            mark.lineCapStyle = .round
            mark.stroke()
        }
    }

    static func settings(selected: Bool) -> UIImage {
        render { ctx in
            let strokeW: CGFloat = selected ? 1.65 : 1.4
            ctx.setStrokeColor(UIColor.black.cgColor)
            ctx.setFillColor(UIColor.black.cgColor)
            ctx.setLineCap(.round)
            ctx.setLineJoin(.round)

            // Precision twin horizontal Acoustic Print letterpress faders
            let rows: [(y: CGFloat, shoeX: CGFloat)] = [
                (8.5, 15.2),
                (16.5, 9.8),
            ]
            for row in rows {
                // Left rail
                let left = UIBezierPath()
                left.move(to: CGPoint(x: 3.4, y: row.y))
                left.addLine(to: CGPoint(x: row.shoeX - 3.3, y: row.y))
                left.lineWidth = strokeW
                left.lineCapStyle = .round
                left.stroke()

                // Right rail
                let right = UIBezierPath()
                right.move(to: CGPoint(x: row.shoeX + 3.3, y: row.y))
                right.addLine(to: CGPoint(x: 21.6, y: row.y))
                right.lineWidth = strokeW
                right.lineCapStyle = .round
                right.stroke()

                // Rectangular letterpress fader shoe (matches VerticalInkFader!)
                let shoeRect = CGRect(x: row.shoeX - 3.0, y: row.y - 3.6, width: 6.0, height: 7.2)
                let shoe = UIBezierPath(roundedRect: shoeRect, cornerRadius: 1.5)
                shoe.lineWidth = strokeW
                if selected {
                    shoe.fill()
                }
                shoe.stroke()
            }
        }
    }

    private static func render(_ draw: (CGContext) -> Void) -> UIImage {
        let format = UIGraphicsImageRendererFormat()
        format.opaque = false
        format.scale = UIScreen.main.scale
        let renderer = UIGraphicsImageRenderer(size: canvasSize, format: format)
        let img = renderer.image { rendererCtx in
            draw(rendererCtx.cgContext)
        }
        return img.withRenderingMode(.alwaysTemplate)
    }
}

/// Lightweight container VC for each native tab (`Home`, `Lab`, `Seals`, `Settings`).
/// The shared persistent `WKWebView` is seamlessly mounted into whichever tab is active,
/// giving zero audio interruption AND full iOS 26/27 Liquid Glass refraction over the live canvas.
@MainActor
final class SoneTabHostViewController: UIViewController {
    let tabSlug: String

    init(tabSlug: String, title: String, image: UIImage, selectedImage: UIImage) {
        self.tabSlug = tabSlug
        super.init(nibName: nil, bundle: nil)
        self.title = title
        self.tabBarItem = UITabBarItem(title: title, image: image, selectedImage: selectedImage)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = UIColor(soneHex: "#F1EDE4")
    }

    func attachWebView(_ webView: WKWebView) {
        if webView.superview !== view {
            webView.removeFromSuperview()
            webView.frame = view.bounds
            webView.autoresizingMask = [.flexibleWidth, .flexibleHeight]
            view.addSubview(webView)
        }
    }
}

/// Native iOS 26/27 Liquid Glass UITabBarController (`Home` -> `Lab` -> `Seals`).
/// Keeps light-ink Acoustic Print glass harmony across ALL circadian phases (Daylight -> Moonlit):
/// forest pine in daylight, warm deep vermilion-rust on Moonlit slate-blue — never stark white or neon mint.
@MainActor
final class SoneRootTabBarController: UITabBarController, UITabBarControllerDelegate {
    private let webEngine = SoneWebViewController()
    private let homeVC = SoneTabHostViewController(
        tabSlug: "home",
        title: "Home",
        image: SoneTabIcons.home(selected: false),
        selectedImage: SoneTabIcons.home(selected: true)
    )
    private let labVC = SoneTabHostViewController(
        tabSlug: "lab",
        title: "Lab",
        image: SoneTabIcons.lab(selected: false),
        selectedImage: SoneTabIcons.lab(selected: true)
    )
    private let sealsVC = SoneTabHostViewController(
        tabSlug: "seals",
        title: "Seals",
        image: SoneTabIcons.seals(selected: false),
        selectedImage: SoneTabIcons.seals(selected: true)
    )
    private let settingsVC = SoneTabHostViewController(
        tabSlug: "settings",
        title: "Settings",
        image: SoneTabIcons.settings(selected: false),
        selectedImage: SoneTabIcons.settings(selected: true)
    )

    private lazy var miniPlayerView: GlassMiniPlayerView = {
        let v = GlassMiniPlayerView()
        v.onTogglePlay = { [weak self] in
            self?.webEngine.triggerHaptic("seal")
            self?.webEngine.togglePlay(silent: true)
        }
        v.onNextVariation = { [weak self] in
            self?.webEngine.triggerHaptic("tap")
            self?.webEngine.nextVariation(silent: true)
        }
        v.onTapOpenHome = { [weak self] in
            self?.webEngine.triggerHaptic("tab")
            self?.selectTabIndex(0)
        }
        return v
    }()

    /// Fallback docked glass capsule for iOS 17–18 (where UITabAccessory is unavailable).
    private var legacyMiniPlayerContainer: UIVisualEffectView?
    private let liveActivity = SoneLiveActivityManager()
    private var needsForegroundUpdate = false
    private var lastSyncedWidgetSnapshot: SoneWidgetSnapshot?
    private var lastControlCenterKey: String = ""
    private var toastBanner: GlassToastBanner?
    private var currentPaperHex: String = SoneState.initialLaunchPalette().paper

    /// Even Moonlit uses dark carbon ink (#111318) on medium moonlit slate paper (#7E8898),
    /// so dark status bar + light glass style keeps icons crisp carbon/pine instead of stark white or mint.
    override var preferredStatusBarStyle: UIStatusBarStyle {
        .darkContent
    }

    override var preferredScreenEdgesDeferringSystemGestures: UIRectEdge {
        selectedIndex == 0 ? [.bottom] : []
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        delegate = self

        // Lock Liquid Glass to light-ink surface mode across all skies so Moonlit (#7E8898)
        // renders warm carbon & pine over frosted slate glass instead of inverted white/mint.
        overrideUserInterfaceStyle = .light

        let initialPalette = SoneState.initialLaunchPalette()
        currentPaperHex = initialPalette.paper
        let initialPaper = UIColor(soneHex: currentPaperHex)
        view.backgroundColor = initialPaper
        tabBar.tintColor = UIColor(soneHex: initialPalette.accent)
        tabBar.unselectedItemTintColor = UIColor(soneHex: initialPalette.ink).withAlphaComponent(0.68)

        if #available(iOS 26.0, *) {
            tabBarMinimizeBehavior = .onScrollDown
        }

        webEngine.loadViewIfNeeded()

        viewControllers = [homeVC, labVC, sealsVC, settingsVC]
        selectedIndex = 0
        homeVC.loadViewIfNeeded()
        homeVC.view.backgroundColor = initialPaper
        homeVC.attachWebView(webEngine.webView)

        toastBanner = GlassToastBanner(hostView: view)

        for name in [UIApplication.willEnterForegroundNotification, UIApplication.didBecomeActiveNotification] {
            NotificationCenter.default.addObserver(
                self, selector: #selector(applyPendingForegroundState(_:)), name: name, object: nil
            )
        }
        webEngine.onStateUpdated = { [weak self] state in
            self?.applyLiveState(state)
        }
        webEngine.onToastRequested = { [weak self] message, inkHex, accentHex, rustHex in
            self?.toastBanner?.show(message: message, inkHex: inkHex, accentHex: accentHex, rustHex: rustHex)
        }
        webEngine.onOpenHome = { [weak self] in
            self?.selectTabIndex(0)
        }
        webEngine.onBridgeReady = { [weak self] in
            guard let self else { return }
            self.syncSelectedTabToWeb()
            self.webEngine.syncNotificationPermissionStatus()
            SoneActionBus.shared.register { [weak self] action in
                self?.performPendingAction(action)
            }
        }
        webEngine.onTerminate = { [weak self] in
            self?.liveActivity.endAll()
            self?.markWidgetPausedOnTerminate()
        }
    }

    private func performPendingAction(_ action: SonePendingAction) {
        switch action {
        case .togglePlay:
            webEngine.triggerHaptic("seal")
            webEngine.togglePlay(silent: true)
        case .play:
            webEngine.triggerHaptic("seal")
            webEngine.play(silent: true)
        case .pause:
            webEngine.triggerHaptic("tap")
            webEngine.pause(silent: true)
        case .nextVariation:
            webEngine.triggerHaptic("tap")
            webEngine.nextVariation(silent: true)
        case let .startMode(mode, enablePomodoro, timerMode, timerMinutes):
            selectTabIndex(0)
            webEngine.triggerHaptic("seal")
            webEngine.startMode(mode, enablePomodoro: enablePomodoro, timerMode: timerMode, timerMinutes: timerMinutes, silent: true)
        case let .openTab(slug):
            switch slug {
            case "lab": selectTabIndex(1)
            case "seals": selectTabIndex(2)
            case "settings": selectTabIndex(3)
            default: selectTabIndex(0)
            }
        }
    }

    private func attachWebViewWithoutFlash(to hostVC: SoneTabHostViewController) {
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        hostVC.loadViewIfNeeded()
        hostVC.view.backgroundColor = UIColor(soneHex: currentPaperHex)
        hostVC.attachWebView(webEngine.webView)
        CATransaction.commit()
    }

    private func selectTabIndex(_ index: Int) {
        guard let vcs = viewControllers, index >= 0, index < vcs.count else { return }
        selectedIndex = index
        setNeedsUpdateOfScreenEdgesDeferringSystemGestures()
        let targetVC = vcs[index]
        if let hostVC = targetVC as? SoneTabHostViewController {
            attachWebViewWithoutFlash(to: hostVC)
            webEngine.selectTab(hostVC.tabSlug)
            updateBottomAccessory(for: hostVC.tabSlug, animated: true)
        }
    }

    // MARK: - UITabBarControllerDelegate

    func tabBarController(_ tabBarController: UITabBarController, shouldSelect viewController: UIViewController) -> Bool {
        if viewController === selectedViewController {
            webEngine.triggerHaptic("tick")
            webEngine.scrollToTop()
            return false
        }
        return true
    }

    func tabBarController(_ tabBarController: UITabBarController, didSelect viewController: UIViewController) {
        guard let hostVC = viewController as? SoneTabHostViewController else { return }
        setNeedsUpdateOfScreenEdgesDeferringSystemGestures()
        attachWebViewWithoutFlash(to: hostVC)
        webEngine.triggerHaptic("tab")
        webEngine.selectTab(hostVC.tabSlug)
        updateBottomAccessory(for: hostVC.tabSlug, animated: true)
    }

    private func syncSelectedTabToWeb() {
        guard let hostVC = selectedViewController as? SoneTabHostViewController else { return }
        webEngine.selectTab(hostVC.tabSlug)
        updateBottomAccessory(for: hostVC.tabSlug, animated: false)
    }

    private func updateBottomAccessory(for tabSlug: String, animated: Bool) {
        if #available(iOS 26.0, *) {
            if tabSlug == "home" {
                if bottomAccessory != nil {
                    setBottomAccessory(nil, animated: animated)
                }
            } else {
                if bottomAccessory == nil {
                    let accessory = UITabAccessory(contentView: miniPlayerView)
                    setBottomAccessory(accessory, animated: animated)
                }
            }
        } else {
            updateLegacyDockedMiniPlayer(visible: tabSlug != "home", animated: animated)
        }
    }

    private func updateLegacyDockedMiniPlayer(visible: Bool, animated: Bool) {
        if visible {
            if legacyMiniPlayerContainer == nil {
                let container = UIVisualEffectView(effect: UIBlurEffect(style: .systemThinMaterialLight))
                container.translatesAutoresizingMaskIntoConstraints = false
                container.layer.cornerRadius = 18
                container.layer.cornerCurve = .continuous
                container.clipsToBounds = true
                container.layer.borderWidth = 0.5
                container.layer.borderColor = UIColor(soneHex: "#262420").withAlphaComponent(0.14).cgColor
                container.alpha = 0

                miniPlayerView.translatesAutoresizingMaskIntoConstraints = false
                container.contentView.addSubview(miniPlayerView)
                view.addSubview(container)

                NSLayoutConstraint.activate([
                    miniPlayerView.leadingAnchor.constraint(equalTo: container.contentView.leadingAnchor),
                    miniPlayerView.trailingAnchor.constraint(equalTo: container.contentView.trailingAnchor),
                    miniPlayerView.topAnchor.constraint(equalTo: container.contentView.topAnchor),
                    miniPlayerView.bottomAnchor.constraint(equalTo: container.contentView.bottomAnchor),

                    container.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor, constant: 14),
                    container.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor, constant: -14),
                    container.bottomAnchor.constraint(equalTo: tabBar.topAnchor, constant: -10),
                    container.heightAnchor.constraint(equalToConstant: 54),
                ])
                legacyMiniPlayerContainer = container
            }
            guard let container = legacyMiniPlayerContainer else { return }
            container.isHidden = false
            let show = {
                container.alpha = 1
                container.transform = .identity
            }
            if animated {
                container.transform = CGAffineTransform(translationX: 0, y: 12)
                UIView.animate(withDuration: 0.24, delay: 0, options: [.curveEaseOut, .beginFromCurrentState], animations: show)
            } else {
                show()
            }
        } else if let container = legacyMiniPlayerContainer, !container.isHidden {
            let hide = {
                container.alpha = 0
                container.transform = CGAffineTransform(translationX: 0, y: 10)
            }
            if animated {
                UIView.animate(withDuration: 0.18, delay: 0, options: [.curveEaseIn, .beginFromCurrentState], animations: hide) { _ in
                    container.isHidden = true
                }
            } else {
                hide()
                container.isHidden = true
            }
        }
    }

    private func syncWidgetSnapshot(with state: SoneState, refreshing: Bool = false) {
        let now = Date()
        let mins: Int
        if state.timerTotalSec >= 60 {
            mins = max(1, Int((state.timerTotalSec / 60.0).rounded()))
        } else {
            mins = max(1, lastSyncedWidgetSnapshot?.timerMinutes ?? 25)
        }

        let isActivelyCounting =
            state.isPlaying &&
            state.timerRunning &&
            state.timerMode != "infinite" &&
            state.timerRemainingSec > 0

        let endDate: Date?
        if isActivelyCounting {
            let computed = now.addingTimeInterval(state.timerRemainingSec)
            if let prev = lastSyncedWidgetSnapshot?.timerEndDate,
               abs(prev.timeIntervalSince(computed)) <= 3.0 {
                endDate = prev
            } else {
                endDate = computed
            }
        } else {
            endDate = nil
        }

        let next = SoneWidgetSnapshot(
            mode: state.mode,
            modeName: state.modeName,
            mixPrint: state.mixPrint,
            isPlaying: state.isPlaying,
            timerMode: state.timerMode,
            timerMinutes: mins,
            timerRunning: state.timerRunning,
            timerEndDate: endDate,
            updatedAt: now,
            paperBase: state.paperBase,
            inkHex: state.inkHex,
            accentHex: state.accentHex,
            rustHex: state.rustHex,
            skyPhase: state.skyPhase,
            isDarkSky: state.isDarkSky
        )

        if let prev = lastSyncedWidgetSnapshot, !next.isMeaningfullyDifferent(from: prev) {
            guard refreshing && next.needsRefresh(comparedTo: SoneWidgetStore.load()) else { return }
        }
        lastSyncedWidgetSnapshot = next
        SoneWidgetStore.save(next)
        WidgetCenter.shared.reloadTimelines(ofKind: SoneWidgetStore.widgetKind)

        let controlKey = "\(state.isPlaying)|\(state.mode)"
        if refreshing || controlKey != lastControlCenterKey {
            lastControlCenterKey = controlKey
            if #available(iOS 18.0, *) {
                ControlCenter.shared.reloadAllControls()
            }
        }
    }

    private func markWidgetPausedOnTerminate() {
        var snap = lastSyncedWidgetSnapshot ?? SoneWidgetStore.load()
        guard snap.isPlaying || snap.timerRunning || snap.timerEndDate != nil else { return }
        snap.isPlaying = false
        snap.timerRunning = false
        snap.timerEndDate = nil
        snap.updatedAt = Date()
        lastSyncedWidgetSnapshot = snap
        SoneWidgetStore.save(snap)
        WidgetCenter.shared.reloadTimelines(ofKind: SoneWidgetStore.widgetKind)
        if #available(iOS 18.0, *) {
            ControlCenter.shared.reloadAllControls()
        }
    }

    private func applyLiveState(_ state: SoneState) {
        syncWidgetSnapshot(with: state)
        liveActivity.sync(with: state)
        guard UIApplication.shared.applicationState != .background else {
            needsForegroundUpdate = true
            return
        }
        needsForegroundUpdate = false
        applyForegroundState(state)
    }

    @objc private func applyPendingForegroundState(_ notification: Notification) {
        if notification.name == UIApplication.didBecomeActiveNotification {
            webEngine.didBecomeActive()
            syncWidgetSnapshot(with: webEngine.state, refreshing: true)
        }
        guard needsForegroundUpdate, UIApplication.shared.applicationState != .background else { return }
        needsForegroundUpdate = false
        applyForegroundState(webEngine.state)
    }

    private func applyForegroundState(_ state: SoneState) {
        miniPlayerView.update(state: state)

        // Unified Acoustic Print semantic accent: pine across all skies (vermilion reserved for Pomodoro)
        let activeTabTint = UIColor(soneHex: state.accentHex)
        let unselectedTabTint = UIColor(soneHex: state.inkHex).withAlphaComponent(0.72)

        tabBar.tintColor = activeTabTint
        tabBar.unselectedItemTintColor = unselectedTabTint

        if state.paperBase != currentPaperHex {
            currentPaperHex = state.paperBase
            let targetPaper = UIColor(soneHex: currentPaperHex)
            UIView.animate(withDuration: 0.45) {
                self.view.backgroundColor = targetPaper
                self.homeVC.viewIfLoaded?.backgroundColor = targetPaper
                self.labVC.viewIfLoaded?.backgroundColor = targetPaper
                self.sealsVC.viewIfLoaded?.backgroundColor = targetPaper
                self.settingsVC.viewIfLoaded?.backgroundColor = targetPaper
            }
        }
    }
}
