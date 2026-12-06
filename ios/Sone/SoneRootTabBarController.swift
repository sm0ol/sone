import UIKit
import WebKit

/// Lightweight container VC for each native tab (`Home`, `Lab`, `Seals`).
/// The shared persistent `WKWebView` is seamlessly mounted into whichever tab is active,
/// giving zero audio interruption AND full iOS 26/27 Liquid Glass refraction over the live canvas.
@MainActor
final class SoneTabHostViewController: UIViewController {
    let tabSlug: String

    init(tabSlug: String, title: String, systemImage: String, selectedImage: String) {
        self.tabSlug = tabSlug
        super.init(nibName: nil, bundle: nil)
        self.title = title
        let img = UIImage(systemName: systemImage)
        let selImg = UIImage(systemName: selectedImage) ?? img
        self.tabBarItem = UITabBarItem(title: title, image: img, selectedImage: selImg)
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
        systemImage: "waveform.path",
        selectedImage: "waveform.path"
    )
    private let labVC = SoneTabHostViewController(
        tabSlug: "lab",
        title: "Lab",
        systemImage: "flask",
        selectedImage: "flask.fill"
    )
    private let sealsVC = SoneTabHostViewController(
        tabSlug: "seals",
        title: "Seals",
        systemImage: "seal",
        selectedImage: "seal.fill"
    )
    private let settingsVC = SoneTabHostViewController(
        tabSlug: "settings",
        title: "Settings",
        systemImage: "gearshape",
        selectedImage: "gearshape.fill"
    )

    private lazy var miniPlayerView: GlassMiniPlayerView = {
        let v = GlassMiniPlayerView()
        v.onTogglePlay = { [weak self] in
            self?.webEngine.triggerHaptic("seal")
            self?.webEngine.togglePlay()
        }
        v.onNextVariation = { [weak self] in
            self?.webEngine.triggerHaptic("tap")
            self?.webEngine.nextVariation()
        }
        v.onTapOpenHome = { [weak self] in
            self?.webEngine.triggerHaptic("tab")
            self?.selectTabIndex(0)
        }
        return v
    }()

    private let liveActivity = SoneLiveActivityManager()
    private var toastBanner: GlassToastBanner?
    private var currentPaperHex: String = "#F1EDE4"

    /// Even Moonlit uses dark carbon ink (#16181D) on medium moonlit slate paper (#8C96A6),
    /// so dark status bar + light glass style keeps icons crisp carbon/rust instead of stark white or mint.
    override var preferredStatusBarStyle: UIStatusBarStyle {
        .darkContent
    }

    override var preferredScreenEdgesDeferringSystemGestures: UIRectEdge {
        [.bottom]
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        delegate = self

        // Lock Liquid Glass to light-ink surface mode across all skies so Moonlit (#8C96A6)
        // renders warm carbon & vermilion-rust over frosted slate glass instead of inverted white/mint.
        overrideUserInterfaceStyle = .light

        let initialPaper = UIColor(soneHex: currentPaperHex)
        view.backgroundColor = initialPaper
        tabBar.tintColor = UIColor(soneHex: "#2A4B3A")
        tabBar.unselectedItemTintColor = UIColor(soneHex: "#262420").withAlphaComponent(0.68)

        if #available(iOS 26.0, *) {
            tabBarMinimizeBehavior = .onScrollDown
        }

        webEngine.loadViewIfNeeded()

        viewControllers = [homeVC, labVC, sealsVC, settingsVC]
        selectedIndex = 0
        homeVC.loadViewIfNeeded()
        homeVC.attachWebView(webEngine.webView)

        toastBanner = GlassToastBanner(hostView: view)

        webEngine.onStateUpdated = { [weak self] state in
            self?.applyLiveState(state)
        }
        webEngine.onToastRequested = { [weak self] message, inkHex, rustHex in
            self?.toastBanner?.show(message: message, inkHex: inkHex, rustHex: rustHex)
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
        }
    }

    private func performPendingAction(_ action: SonePendingAction) {
        switch action {
        case .togglePlay:
            webEngine.triggerHaptic("seal")
            webEngine.togglePlay()
        case .play:
            webEngine.triggerHaptic("seal")
            webEngine.play()
        case .pause:
            webEngine.triggerHaptic("tap")
            webEngine.pause()
        case .nextVariation:
            webEngine.triggerHaptic("tap")
            webEngine.nextVariation()
        case let .startMode(mode, enablePomodoro):
            selectTabIndex(0)
            webEngine.triggerHaptic("seal")
            webEngine.startMode(mode, enablePomodoro: enablePomodoro)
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
        guard #available(iOS 26.0, *) else { return }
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
    }

    private func applyLiveState(_ state: SoneState) {
        miniPlayerView.update(state: state)
        if state.liveActivitiesEnabled {
            liveActivity.sync(with: state)
        } else {
            liveActivity.endAll()
        }

        // Daylight/Dawn/Golden: crisp forest pine; Moonlit slate: warm vermilion-rust ember!
        let activeTabTint = state.isDarkSky
            ? UIColor(soneHex: state.rustHex)
            : UIColor(soneHex: state.accentHex)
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
