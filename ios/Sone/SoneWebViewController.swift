import MediaPlayer
import UIKit
import UserNotifications
import WebKit

/// Persistent single WKWebView engine + native iOS bridge (AudioSession + Haptics + State/Toast events).
/// Hosted inside `SoneRootTabBarController` so switching `Home` <-> `Lab` <-> `Seals` never interrupts audio.
@MainActor
final class SoneWebViewController: UIViewController, WKScriptMessageHandler, WKNavigationDelegate {
    let state = SoneState()
    private let audioSession = AudioSessionCoordinator()
    private let haptics = HapticBridge()

    private(set) var webView: WKWebView!
    private var terminateObserver: NSObjectProtocol?
    private var cloudObserver: NSObjectProtocol?
    private var lastRemoteToggleAt: TimeInterval = 0
    private let cloudSyncKey = "sone.sync.v1"

    var onStateUpdated: ((SoneState) -> Void)?
    var onToastRequested: ((String, String, String) -> Void)?
    var onBridgeReady: (() -> Void)?
    var onTerminate: (() -> Void)?

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = UIColor(soneHex: state.paperBase)

        configureBridges()
        configureWebView()
        loadBundledApp()

        terminateObserver = NotificationCenter.default.addObserver(
            forName: UIApplication.willTerminateNotification,
            object: nil,
            queue: .main
        ) { [weak self] _ in
            Task { @MainActor [weak self] in
                self?.audioSession.shutdown()
                self?.onTerminate?()
            }
        }

        cloudObserver = NotificationCenter.default.addObserver(
            forName: NSUbiquitousKeyValueStore.didChangeExternallyNotification,
            object: NSUbiquitousKeyValueStore.default,
            queue: .main
        ) { [weak self] _ in
            Task { @MainActor [weak self] in
                self?.pushCurrentCloudSnapshotToWeb()
            }
        }
    }

    func play() {
        callBridge("play()")
    }

    func pause() {
        callBridge("pause()")
    }

    func togglePlay() {
        callBridge("togglePlay()")
    }

    func nextVariation() {
        callBridge("nextVariation()")
    }

    func startMode(_ mode: String, enablePomodoro: Bool, timerMode: String? = nil, timerMinutes: Int? = nil) {
        let allowed = Set(["pure", "relax", "focus", "adhd-beta", "adhd-gamma"])
        let safeMode = allowed.contains(mode) ? mode : "focus"
        let timerJs: String
        if safeMode == "pure" {
            timerJs = ""
        } else if let explicitTimer = timerMode, ["infinite", "countdown", "pomodoro"].contains(explicitTimer) {
            if let mins = timerMinutes, mins >= 1 {
                timerJs = "if (window.__soneBridge.startTimer) { window.__soneBridge.startTimer('\(explicitTimer)', \(mins)); }"
            } else {
                timerJs = "if (window.__soneBridge.startTimer) { window.__soneBridge.startTimer('\(explicitTimer)'); }"
            }
        } else if enablePomodoro {
            let mins = max(1, timerMinutes ?? 25)
            timerJs = "if (window.__soneBridge.startPomodoro) { window.__soneBridge.startPomodoro(\(mins)); }"
        } else {
            timerJs = ""
        }
        audioSession.ensureActiveForPlayback { [weak self] in
            Task { @MainActor [weak self] in
                guard let self else { return }
                let js = """
                if (window.__soneBridge) {
                  window.__soneBridge.setMode('\(safeMode)');
                  \(timerJs)
                  setTimeout(function() { window.__soneBridge && window.__soneBridge.play(); }, 180);
                }
                """
                self.webView.evaluateJavaScript(js, completionHandler: nil)
            }
        }
    }

    func selectTab(_ tab: String) {
        let safeTab: String
        switch tab {
        case "lab", "seals", "settings":
            safeTab = tab
        default:
            safeTab = "home"
        }
        callBridge("setTab('\(safeTab)')")
    }

    func scrollToTop() {
        callBridge("scrollToTop()")
    }

    func triggerHaptic(_ kind: String) {
        haptics.trigger(kind)
    }

    func syncICloudStatusAndPull() {
        let signedIn = FileManager.default.ubiquityIdentityToken != nil
        callBridge("setICloudAvailable(\(signedIn ? "true" : "false"))")
        if signedIn {
            NSUbiquitousKeyValueStore.default.synchronize()
            pushCurrentCloudSnapshotToWeb()
        }
    }

    private func pushCurrentCloudSnapshotToWeb() {
        guard let raw = NSUbiquitousKeyValueStore.default.string(forKey: cloudSyncKey),
              !raw.isEmpty,
              let data = raw.data(using: .utf8) else {
            return
        }
        let b64 = data.base64EncodedString()
        callBridge("receiveCloudSnapshot('\(b64)')")
    }

    private func saveCloudSnapshot(_ json: String) {
        guard FileManager.default.ubiquityIdentityToken != nil else { return }
        NSUbiquitousKeyValueStore.default.set(json, forKey: cloudSyncKey)
        NSUbiquitousKeyValueStore.default.synchronize()
    }

    func syncNotificationPermissionStatus() {
        UNUserNotificationCenter.current().getNotificationSettings { [weak self] settings in
            let status: String
            switch settings.authorizationStatus {
            case .authorized, .provisional, .ephemeral:
                status = "granted"
            case .denied:
                status = "denied"
            default:
                status = "default"
            }
            Task { @MainActor [weak self] in
                self?.callBridge("setNotificationPermission('\(status)')")
            }
        }
    }

    private func requestNativeNotificationPermission() {
        UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound]) { [weak self] granted, _ in
            let status = granted ? "granted" : "denied"
            Task { @MainActor [weak self] in
                self?.callBridge("setNotificationPermission('\(status)')")
            }
        }
    }

    private func scheduleNativeNotification(title: String, body: String, silent: Bool) {
        let content = UNMutableNotificationContent()
        content.title = title
        content.body = body
        if !silent {
            content.sound = .default
        }
        let trigger = UNTimeIntervalNotificationTrigger(timeInterval: 0.1, repeats: false)
        let request = UNNotificationRequest(
            identifier: "sone-session-\(UUID().uuidString)",
            content: content,
            trigger: trigger
        )
        UNUserNotificationCenter.current().add(request, withCompletionHandler: nil)
    }

    private func configureBridges() {
        audioSession.onRequestPlay = { [weak self] in
            self?.callBridge("play()")
        }
        audioSession.onRequestPause = { [weak self] in
            self?.callBridge("pause()")
        }
        audioSession.onRouteChanged = { [weak self] route in
            self?.callBridge("setAudioOutputRoute('\(route)')")
        }
        registerRemoteCommands()
    }

    /// Registers native MPRemoteCommandCenter handlers WITHOUT overwriting MPNowPlayingInfoCenter
    /// metadata (which WebKit's MediaSession owns), ensuring Lock Screen & AirPods Play/Pause/Skip
    /// always execute reliably even while the iPhone screen is locked and JS timers are throttled.
    private func registerRemoteCommands() {
        let center = MPRemoteCommandCenter.shared()

        center.playCommand.isEnabled = true
        center.playCommand.addTarget { [weak self] _ in
            Task { @MainActor [weak self] in
                self?.play()
            }
            return .success
        }

        center.pauseCommand.isEnabled = true
        center.pauseCommand.addTarget { [weak self] _ in
            Task { @MainActor [weak self] in
                self?.pause()
            }
            return .success
        }

        center.togglePlayPauseCommand.isEnabled = true
        center.togglePlayPauseCommand.addTarget { [weak self] _ in
            Task { @MainActor [weak self] in
                guard let self else { return }
                let now = ProcessInfo.processInfo.systemUptime
                guard now - self.lastRemoteToggleAt > 0.3 else { return }
                self.lastRemoteToggleAt = now
                self.togglePlay()
            }
            return .success
        }

        center.nextTrackCommand.isEnabled = true
        center.nextTrackCommand.addTarget { [weak self] _ in
            Task { @MainActor [weak self] in
                self?.nextVariation()
            }
            return .success
        }
    }

    private func configureWebView() {
        let config = WKWebViewConfiguration()
        config.allowsInlineMediaPlayback = true
        config.mediaTypesRequiringUserActionForPlayback = []
        config.allowsAirPlayForMediaPlayback = true
        config.websiteDataStore = .default()

        let platformScript = WKUserScript(
            source: "window.__SONE_PLATFORM__ = 'ios';",
            injectionTime: .atDocumentStart,
            forMainFrameOnly: true
        )
        config.userContentController.addUserScript(platformScript)
        config.userContentController.add(self, name: "sone")

        if let webRoot = resolveWebRootURL() {
            let handler = SoneSchemeHandler(webRootURL: webRoot)
            config.setURLSchemeHandler(handler, forURLScheme: SoneSchemeHandler.scheme)
        }

        let wv = WKWebView(frame: view.bounds, configuration: config)
        wv.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        wv.navigationDelegate = self
        wv.isOpaque = false
        wv.backgroundColor = .clear
        wv.scrollView.backgroundColor = .clear
        wv.scrollView.contentInsetAdjustmentBehavior = .never
        wv.scrollView.showsHorizontalScrollIndicator = false
        wv.scrollView.alwaysBounceHorizontal = false
        wv.scrollView.bounces = true
        #if DEBUG
        if #available(iOS 16.4, *) {
            wv.isInspectable = true
        }
        #endif

        self.webView = wv
    }

    private func resolveWebRootURL() -> URL? {
        if let bundled = Bundle.main.resourceURL?.appendingPathComponent("WebDist", isDirectory: true),
           FileManager.default.fileExists(atPath: bundled.appendingPathComponent("index.html").path) {
            return bundled
        }
        return nil
    }

    private func loadBundledApp() {
        guard resolveWebRootURL() != nil else {
            let html = """
            <!doctype html>
            <html><body style="background:#F1EDE4;color:#262420;font-family:-apple-system,serif;padding:64px 28px;line-height:1.5">
            <h2>Sone WebDist missing</h2>
            <p>Run <code>pnpm ios:sync</code> in the project root before building in Xcode.</p>
            </body></html>
            """
            webView.loadHTMLString(html, baseURL: nil)
            return
        }
        webView.load(URLRequest(url: SoneSchemeHandler.entryURL))
    }

    private func callBridge(_ invocation: String) {
        let js = "window.__soneBridge && window.__soneBridge.\(invocation);"
        webView.evaluateJavaScript(js, completionHandler: nil)
    }

    // MARK: - WKScriptMessageHandler

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.name == "sone",
              let dict = message.body as? [String: Any],
              let type = dict["type"] as? String else {
            return
        }

        switch type {
        case "state":
            guard let payloadObj = dict["payload"],
                  JSONSerialization.isValidJSONObject(payloadObj),
                  let data = try? JSONSerialization.data(withJSONObject: payloadObj),
                  let decoded = try? JSONDecoder().decode(SoneStatePayload.self, from: data) else {
                return
            }
            applyState(decoded)

        case "haptic":
            if let kind = dict["kind"] as? String {
                haptics.trigger(kind)
            }

        case "toast":
            if let text = dict["message"] as? String, !text.isEmpty {
                onToastRequested?(text, state.inkHex, state.rustHex)
            }

        case "requestNotificationPermission":
            requestNativeNotificationPermission()

        case "notify":
            if let title = dict["title"] as? String,
               let body = dict["body"] as? String {
                let silent = (dict["silent"] as? Bool) ?? false
                scheduleNativeNotification(title: title, body: body, silent: silent)
            }

        case "cloudPush":
            if let payload = dict["payload"] as? String, !payload.isEmpty {
                saveCloudSnapshot(payload)
            }

        case "cloudPull":
            syncICloudStatusAndPull()

        case "ready":
            syncICloudStatusAndPull()
            callBridge("setAudioOutputRoute('\(audioSession.currentOutputRouteKind())')")
            onBridgeReady?()

        default:
            break
        }
    }

    private func applyState(_ payload: SoneStatePayload) {
        state.apply(payload)
        audioSession.updatePlayback(isPlaying: state.isPlaying)
        onStateUpdated?(state)
    }

    // MARK: - WKNavigationDelegate

    func webView(
        _ webView: WKWebView,
        decidePolicyFor navigationAction: WKNavigationAction,
        decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
    ) {
        guard let url = navigationAction.request.url else {
            decisionHandler(.allow)
            return
        }
        if url.scheme == SoneSchemeHandler.scheme || url.scheme == "about" || url.scheme == "blob" || url.scheme == "data" {
            decisionHandler(.allow)
            return
        }
        if url.scheme == "http" || url.scheme == "https" {
            UIApplication.shared.open(url)
            decisionHandler(.cancel)
            return
        }
        decisionHandler(.allow)
    }
}
