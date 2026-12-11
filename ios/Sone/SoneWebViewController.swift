import SafariServices
import SoneAudioHost
import UIKit
import UserNotifications
import WebKit

/// Owns Sone's native audio host and persistent WKWebView UI.
/// Hosted inside `SoneRootTabBarController` so switching `Home` <-> `Lab` <-> `Seals` never interrupts audio.
@MainActor
final class SoneWebViewController: UIViewController, WKScriptMessageHandler, WKNavigationDelegate {
    // An AudioPlaybackIntent may arrive before UIKit creates the first scene.
    static let shared = SoneWebViewController()
    private let widgets = SoneWidgetPublisher()
    private let liveActivity = SoneLiveActivityManager()
    private var widgetLibrary = SoneWidgetLibrary.load()
    private var preparedAudio = false
    private var widgetRevision = 0
    private var pendingWidgetRevision: Int?
    let state = SoneState()
    private let audioSession = AudioSessionCoordinator()
    private let nowPlaying = NowPlayingBridge()
    private let haptics = HapticBridge()
    private var nativeAudio: SoneNativeAudioEngine?
    private var bridgeReady = false
    private var needsWebReload = false
    private var recoveringSession = false
    private var pendingWebAction: (() -> Void)?
    private var startingPlayback = false
    private var liveMix: [String: Any]?
    private var playbackRevision = 0
    private var scopeRequested = true
    private var hostVisible = true
    private var didRevealInitialPaint = false

    private(set) var webView: WKWebView!
    private var terminateObserver: NSObjectProtocol?
    private var cloudObserver: NSObjectProtocol?
    private let cloudSyncKey = "sone.sync.v1"

    var onStateUpdated: ((SoneState) -> Void)?
    var onToastRequested: ((String, String, String, String) -> Void)?
    var onOpenHome: (() -> Void)?
    var onBridgeReady: (() -> Void)?

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = UIColor(soneHex: state.paperBase)

        preparePlayback()
        configureWebView()
        loadBundledApp()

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

    enum WidgetError: Error { case unavailable, invalidMode, startFailed }

    func performWidgetAction(_ action: String) async throws {
        if action == "pause", nativeAudio == nil {
            widgets.markWidgetPausedOnTerminate()
            return
        }
        preparePlayback()
        guard let nativeAudio else { throw WidgetError.unavailable }
        pendingWebAction = nil
        if action == "pause" {
            pause(silent: true)
            return
        }
        let playing = nativeAudio.isPlaying
        if action == "play", playing {
            reconcilePlayback()
            return
        }

        let cold = !bridgeReady && liveMix == nil
        let previous = cold ? widgetLibrary?.activeMode ?? SoneWidgetStore.load().mode : state.mode
        let target = action == "play" ? previous : action
        guard let mode = SoneWidgetMode.all.first(where: { $0.id == target }) else {
            throw WidgetError.invalidMode
        }
        let volume = cold ? widgetLibrary?.masterVolume ?? state.masterVolume : state.masterVolume
        let config = mode.playbackConfig(
            library: widgetLibrary, current: playing || !bridgeReady ? liveMix : nil,
            volume: volume, selectingMode: action != "play"
        )
        if cold, let library = widgetLibrary {
            audioSession.setMixWithOtherAudio(library.mixWithOtherAudio)
            nativeAudio.setMasterWarmth(Float(library.masterWarmth))
            state.liveActivitiesEnabled = library.liveActivitiesEnabled
        }
        if target != previous { nativeAudio.setSessionArcOverrides(beatHz: nil, neuralHz: nil) }
        try nativeAudio.updateConfig(json: JSONSerialization.data(withJSONObject: config))
        liveMix = config
        state.mode = target
        state.modeName = mode.name
        state.modeCue = mode.cue
        state.masterVolume = volume
        state.mixPrint = widgetLibrary?.modes[target]?.mixPrint
        widgetLibrary?.activeMode = target
        widgetLibrary?.save()
        widgetRevision += 1
        pendingWidgetRevision = widgetRevision
        if playing {
            sendNativePlaybackState(true)
            return
        }
        let fade = state.widgetResumeFade(enabled: widgetLibrary?.sleepFadeEnabled == true)
        nativeAudio.setSleepFadeGain(fade.gain, remainingSec: fade.seconds, windowSec: fade.window)
        let started = await withCheckedContinuation { continuation in
            startNativePlayback { continuation.resume(returning: $0) }
        }
        if !started { throw WidgetError.startFailed }
    }

    func play(silent: Bool = false) {
        if nativeAudio?.isPlaying == true {
            reconcilePlayback()
        } else if !bridgeReady, liveMix != nil {
            startNativePlayback()
        } else if !bridgeReady {
            pendingWebAction = { [weak self] in self?.play(silent: silent) }
        } else {
            callBridge("play(\(silent))")
        }
    }

    func pause(silent: Bool = false) {
        pendingWebAction = nil
        audioSession.cancelInterruptionResume()
        if let nativeAudio {
            playbackRevision += 1
            startingPlayback = false
            nativeAudio.stop()
            sendNativePlaybackState(false)
        } else {
            callBridge("pause(\(silent))")
        }
    }

    func togglePlay(silent: Bool = false) {
        // Widget and lock-screen actions also work while WebKit is recovering.
        guard let nativeAudio else {
            callBridge("togglePlay(\(silent))")
            return
        }
        if startingPlayback || nativeAudio.isPlaying { pause(silent: silent) } else { play(silent: silent) }
    }

    func nextVariation(silent: Bool = false) {
        callBridge("nextVariation(\(silent))")
    }

    func startMode(
        _ mode: String,
        enablePomodoro: Bool,
        timerMode: String? = nil,
        timerMinutes: Int? = nil,
        silent: Bool = true
    ) {
        guard bridgeReady else {
            pendingWebAction = { [weak self] in
                self?.startMode(mode, enablePomodoro: enablePomodoro, timerMode: timerMode, timerMinutes: timerMinutes, silent: silent)
            }
            return
        }
        let safeMode = canonicalMode(mode)
        let timerJs: String
        if let explicitTimer = timerMode, ["infinite", "countdown", "pomodoro"].contains(explicitTimer) {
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
        let js = """
        if (window.__soneBridge) {
          window.__soneBridge.setMode('\(safeMode)', \(silent));
          \(timerJs)
          window.__soneBridge.play(\(silent));
        }
        """
        if nativeAudio != nil {
            webView.evaluateJavaScript(js, completionHandler: nil)
        } else {
            audioSession.ensureActiveForPlayback { [weak self] active in
                if active { self?.webView?.evaluateJavaScript(js, completionHandler: nil) }
            }
        }
    }

    private func canonicalMode(_ raw: String) -> String {
        switch raw.lowercased() {
        case "pure": return "pure"
        case "relax", "drift": return "relax"
        case "focus", "steady": return "focus"
        case "adhd-beta", "pulse", "beta": return "adhd-beta"
        case "adhd-gamma", "lucid", "gamma": return "adhd-gamma"
        default: return "focus"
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
        webView?.scrollView.bounces = (safeTab != "home")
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

    private func preparePlayback() {
        guard !preparedAudio else { return }
        preparedAudio = true
        configureBridges()
        if let webRoot = resolveWebRootURL() {
            do {
                nativeAudio = try SoneNativeAudioEngine(webRootURL: webRoot)
            } catch {
                NSLog("Sone native audio initialization failed: %@", error.localizedDescription)
            }
        }
        nativeAudio?.setOutputRoute(audioSession.currentOutputRouteKind())
        updateNativeVisibility()
        nativeAudio?.onSleepComplete = { [weak self] in
            self?.state.timerRunning = false
            self?.state.timerRemainingSec = 0
            self?.state.formattedTime = "00:00"
            self?.sendNativePlaybackState(false)
        }
        nativeAudio?.onTelemetry = { [weak self] telemetry in
            guard let data = try? JSONEncoder().encode(telemetry) else { return }
            let json = String(decoding: data, as: UTF8.self)
            self?.webView?.evaluateJavaScript("window.__soneNativeAudioBridge?.onTelemetry(\(json))", completionHandler: nil)
        }
        nativeAudio?.onScopeFrame = { [weak self] base64 in
            self?.webView?.evaluateJavaScript("window.__soneNativeAudioBridge?.onScope('\(base64)')", completionHandler: nil)
        }

        terminateObserver = NotificationCenter.default.addObserver(
            forName: UIApplication.willTerminateNotification,
            object: nil,
            queue: .main
        ) { [weak self] _ in
            Task { @MainActor [weak self] in
                guard let self else { return }
                self.playbackRevision += 1
                self.nativeAudio?.shutdown()
                self.audioSession.shutdown()
                self.nowPlaying.setEnabled(false)
                self.liveActivity.endAll()
                self.widgets.markWidgetPausedOnTerminate()
            }
        }
    }

    private func configureBridges() {
        audioSession.onRequestPlay = { [weak self] in
            guard let self else { return }
            if self.nativeAudio != nil {
                self.startNativePlayback()
            } else {
                self.audioSession.ensureActiveForPlayback { [weak self] active in
                    if active { self?.play(silent: true) }
                }
            }
        }
        audioSession.onRequestPause = { [weak self] in
            self?.suspendNativePlayback()
        }
        audioSession.onRouteChanged = { [weak self] route in
            self?.updateAudioOutputRoute(route)
        }
        audioSession.onMediaServicesReset = { [weak self] in
            self?.suspendNativePlayback(resetGraph: true)
        }
        audioSession.onMixPolicyChanged = { [weak self] mixing in
            guard let self else { return }
            self.nowPlaying.setEnabled(!mixing)
            if !mixing { self.nowPlaying.update(state: self.state) }
        }
        audioSession.onHostVisibilityChanged = { [weak self] visible in
            guard let self else { return }
            self.hostVisible = visible
            self.updateNativeVisibility()
        }
        nowPlaying.onPlay = { [weak self] in self?.play(silent: true) }
        nowPlaying.onPause = { [weak self] in self?.pause(silent: true) }
        nowPlaying.onTogglePlay = { [weak self] in self?.togglePlay(silent: true) }
        nowPlaying.onNextVariation = { [weak self] in self?.nextVariation(silent: true) }
    }

    private func configureWebView() {
        let config = WKWebViewConfiguration()
        config.allowsInlineMediaPlayback = true
        config.mediaTypesRequiringUserActionForPlayback = []
        config.allowsAirPlayForMediaPlayback = true
        config.suppressesIncrementalRendering = true
        config.websiteDataStore = .default()

        if let webRoot = resolveWebRootURL() {
            let handler = SoneSchemeHandler(webRootURL: webRoot)
            config.setURLSchemeHandler(handler, forURLScheme: SoneSchemeHandler.scheme)
        }

        let platformScript = WKUserScript(
            source: "window.__SONE_PLATFORM__ = 'ios'; window.__SONE_NATIVE_AUDIO__ = \(nativeAudio != nil);",
            injectionTime: .atDocumentStart,
            forMainFrameOnly: true
        )
        config.userContentController.addUserScript(platformScript)
        config.userContentController.add(self, name: "sone")

        let wv = WKWebView(frame: view.bounds, configuration: config)
        wv.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        wv.navigationDelegate = self
        wv.isOpaque = false
        wv.backgroundColor = .clear
        wv.allowsLinkPreview = false
        wv.alpha = 0
        wv.scrollView.backgroundColor = .clear
        wv.scrollView.contentInsetAdjustmentBehavior = .never
        wv.scrollView.showsHorizontalScrollIndicator = false
        wv.scrollView.alwaysBounceHorizontal = false
        wv.scrollView.bounces = false
        wv.scrollView.minimumZoomScale = 1.0
        wv.scrollView.maximumZoomScale = 1.0
        wv.scrollView.keyboardDismissMode = .interactive
        #if DEBUG
        if #available(iOS 16.4, *) {
            wv.isInspectable = true
        }
        #endif

        self.webView = wv
        updateNativeVisibility()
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

    private func revealWebViewIfNeeded() {
        guard !didRevealInitialPaint else { return }
        didRevealInitialPaint = true
        UIView.animate(withDuration: 0.22, delay: 0, options: [.curveEaseOut, .allowUserInteraction]) {
            self.webView.alpha = 1
        }
    }

    private func callBridge(_ invocation: String) {
        let js = "window.__soneBridge && window.__soneBridge.\(invocation);"
        webView?.evaluateJavaScript(js, completionHandler: nil)
    }

    private func updateNativeVisibility() {
        nativeAudio?.setHostVisible(bridgeReady && scopeRequested && hostVisible)
    }

    private func updateAudioOutputRoute(_ route: String) {
        nativeAudio?.setOutputRoute(route)
        callBridge("setAudioOutputRoute('\(route)')")
    }

    func didBecomeActive() {
        if needsWebReload {
            needsWebReload = false
            loadBundledApp()
        }
        reconcilePlayback()
        widgets.syncWidgetSnapshot(with: state, refreshing: true)
    }

    private func reconcilePlayback(restoringPage: Bool = false) {
        guard let nativeAudio, !startingPlayback else { return }
        // isRunning alone can mean that only a chime or a pause tail is audible.
        sendNativePlaybackState(nativeAudio.isPlaying, restoringPage: restoringPage)
    }

    private func publishState() {
        widgets.syncWidgetSnapshot(with: state)
        liveActivity.sync(with: state)
        onStateUpdated?(state)
    }

    private func sendNativePlaybackState(_ isPlaying: Bool, restoringPage: Bool = false) {
        audioSession.updatePlayback(isPlaying: isPlaying)
        if !isPlaying && state.isPlaying { audioSession.scheduleDeactivateIfIdle() }
        state.setPlayback(isPlaying)
        if !audioSession.mixWithOtherAudio { nowPlaying.update(state: state) }
        publishState()
        guard bridgeReady else { return }

        var restore = ""
        if pendingWidgetRevision != nil || (restoringPage && (isPlaying || recoveringSession)), let liveMix {
            if let data = try? JSONSerialization.data(withJSONObject: [liveMix, state.timerResumeSnapshot]) {
                let json = String(decoding: data, as: UTF8.self)
                restore = "window.__soneBridge?.restoreSession?.(...\(json));"
            }
        }
        var script = restore + "window.__soneNativeAudioBridge?.onState({ isPlaying: \(isPlaying), ready: true });"
        if let revision = pendingWidgetRevision {
            // Messages sent before the restore must not overwrite the new mix.
            script += "window.webkit.messageHandlers.sone.postMessage({type:'widgetApplied', revision:\(revision)});"
        }
        webView.evaluateJavaScript(script, completionHandler: nil)
    }

    private func startNativePlayback(completion: (@MainActor @Sendable (Bool) -> Void)? = nil) {
        guard let nativeAudio else { completion?(false); return }
        playbackRevision += 1
        let revision = playbackRevision
        startingPlayback = true
        audioSession.updatePlayback(isPlaying: true)
        audioSession.ensureActiveForPlayback { [weak self] active in
            guard let self, self.playbackRevision == revision else { completion?(false); return }
            guard active else {
                self.startingPlayback = false
                self.sendNativePlaybackState(false)
                completion?(false)
                return
            }
            nativeAudio.start { [weak self] started in
                guard let self, self.playbackRevision == revision else { completion?(false); return }
                self.startingPlayback = false
                self.sendNativePlaybackState(started)
                completion?(started)
            }
        }
    }

    private func suspendNativePlayback(resetGraph: Bool = false) {
        guard let nativeAudio else {
            if state.isPlaying { callBridge("pause(true)") }
            return
        }
        playbackRevision += 1
        startingPlayback = false
        nativeAudio.suspend(resetGraph: resetGraph)
        sendNativePlaybackState(false)
    }

    private func handleNativeAudio(_ action: String, payload: [String: Any]) {
        guard let nativeAudio else { return }
        switch action {
        case "start":
            if nativeAudio.isPlaying {
                reconcilePlayback()
            } else if !startingPlayback {
                startNativePlayback()
            }
        case "stop":
            pause()
        case "updateConfig":
            guard let config = payload["config"] as? [String: Any],
                  let data = try? JSONSerialization.data(withJSONObject: config) else { return }
            do {
                let isPatch = payload["isPatch"] as? Bool ?? false
                try nativeAudio.updateConfig(json: data, isPatch: isPatch)
                if !isPatch { liveMix = config }
            } catch {
                NSLog("Sone native audio config rejected: %@", error.localizedDescription)
            }
        case "setHostVisible":
            if let visible = payload["visible"] as? Bool {
                scopeRequested = visible
                updateNativeVisibility()
                if visible && bridgeReady { reconcilePlayback() }
            }
        case "nextVariation":
            nativeAudio.nextVariation()
        case "triggerChime":
            let kind = payload["kind"] as? String ?? "focus-end"
            audioSession.ensureActiveForPlayback { active in
                if active { nativeAudio.triggerChime(kind) }
            }
        case "triggerFoley":
            // Only emit audio foley while actively playing so paused UI taps never hijack Spotify/Podcasts.
            guard nativeAudio.isPlaying,
                  let kind = payload["kind"] as? String else { return }
            nativeAudio.triggerFoley(kind)
        case "setOutputRoute":
            if let route = payload["route"] as? String { nativeAudio.setOutputRoute(route) }
        case "setCircadianPhase":
            if let phase = payload["phase"] as? String { nativeAudio.setCircadianPhase(phase) }
        case "setMasterWarmth":
            if let tilt = payload["tilt"] as? NSNumber { nativeAudio.setMasterWarmth(tilt.floatValue) }
        case "setSleepFadeGain":
            if let gain = payload["gain"] as? NSNumber {
                nativeAudio.setSleepFadeGain(
                    gain.floatValue,
                    remainingSec: (payload["remainingSec"] as? NSNumber)?.floatValue ?? 0,
                    windowSec: (payload["windowSec"] as? NSNumber)?.floatValue ?? 0
                )
            }
        case "setSessionAge":
            if let seconds = payload["seconds"] as? NSNumber { nativeAudio.setSessionAge(seconds.floatValue) }
        case "setNeuralBypass":
            if let bypass = payload["bypass"] as? Bool { nativeAudio.setNeuralBypass(bypass) }
        case "setSessionArcOverrides":
            let arc = (payload["sessionArc"] as? [String: Any])
                .flatMap { try? JSONSerialization.data(withJSONObject: $0) }
                .flatMap { try? JSONDecoder().decode(SoneTelemetryPayload.SessionArc.self, from: $0) }
            nativeAudio.setSessionArcOverrides(
                beatHz: (payload["beatHz"] as? NSNumber)?.floatValue,
                neuralHz: (payload["neuralHz"] as? NSNumber)?.floatValue,
                sessionArc: arc
            )
        case "resetSessionAge":
            nativeAudio.resetSessionAge()
        default:
            break
        }
    }

    // MARK: - WKScriptMessageHandler

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.name == "sone",
              let dict = message.body as? [String: Any],
              let type = dict["type"] as? String else {
            return
        }

        switch type {
        case "widgetApplied":
            if let revision = dict["revision"] as? Int, revision == pendingWidgetRevision {
                pendingWidgetRevision = nil
            }
        case "widgetLibrary":
            guard bridgeReady, pendingWidgetRevision == nil,
                  let payload = dict["payload"] as? [String: Any],
                  let data = try? JSONSerialization.data(withJSONObject: payload),
                  let library = try? JSONDecoder().decode(SoneWidgetLibrary.self, from: data) else { return }
            widgetLibrary = library
            library.save()
        case "nativeAudio":
            guard pendingWidgetRevision == nil || dict["action"] as? String == "setHostVisible" else { return }
            if let action = dict["action"] as? String {
                handleNativeAudio(action, payload: dict["payload"] as? [String: Any] ?? [:])
            }

        case "setMixWithOtherAudio":
            if let enabled = dict["enabled"] as? Bool {
                audioSession.setMixWithOtherAudio(enabled)
            }

        case "state":
            guard let payloadObj = dict["payload"],
                  JSONSerialization.isValidJSONObject(payloadObj),
                  let data = try? JSONSerialization.data(withJSONObject: payloadObj),
                  let decoded = try? JSONDecoder().decode(SoneStatePayload.self, from: data) else {
                return
            }
            applyState(decoded)

        case "copyMixLink":
            if let link = dict["url"] as? String, link.hasPrefix("https://sone.audio/?") {
                UIPasteboard.general.string = link
            }

        case "openHome":
            onOpenHome?()

        case "haptic":
            if let kind = dict["kind"] as? String {
                haptics.trigger(kind)
            }

        case "toast":
            if let text = dict["message"] as? String, !text.isEmpty {
                onToastRequested?(text, state.inkHex, state.accentHex, state.rustHex)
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
            bridgeReady = true
            needsWebReload = false
            updateNativeVisibility()
            reconcilePlayback(restoringPage: true)
            recoveringSession = false
            revealWebViewIfNeeded()
            syncICloudStatusAndPull()
            updateAudioOutputRoute(audioSession.currentOutputRouteKind())
            let pending = pendingWebAction
            pendingWebAction = nil
            onBridgeReady?()
            pending?()

        default:
            break
        }
    }

    private func applyState(_ payload: SoneStatePayload) {
        guard bridgeReady, pendingWidgetRevision == nil else { return }
        let playing = startingPlayback ? state.isPlaying : nativeAudio?.isPlaying
        guard state.apply(payload, nativePlaying: playing, starting: startingPlayback) else {
            // A stale page must not replace the native widget and timer snapshot.
            reconcilePlayback()
            return
        }
        if nativeAudio == nil { audioSession.updatePlayback(isPlaying: payload.isPlaying) }
        if !audioSession.mixWithOtherAudio { nowPlaying.update(state: state) }
        publishState()
    }

    private func presentExternalURL(_ url: URL) {
        let safari = SFSafariViewController(url: url)
        safari.preferredBarTintColor = UIColor(soneHex: state.paperBase)
        safari.preferredControlTintColor = UIColor(soneHex: state.accentHex)
        safari.dismissButtonStyle = .close

        var presenter: UIViewController? = view.window?.rootViewController
        while let presented = presenter?.presentedViewController {
            presenter = presented
        }
        if let presenter {
            presenter.present(safari, animated: true)
        } else {
            UIApplication.shared.open(url)
        }
    }

    // MARK: - WKNavigationDelegate

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        revealWebViewIfNeeded()
    }

    func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
        bridgeReady = false
        updateNativeVisibility()
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        didRevealInitialPaint = false
        webView.alpha = 0
        recoveringSession = state.isPlaying
        bridgeReady = false
        scopeRequested = true
        updateNativeVisibility()
        // Reload only the UI. Keep the audio graph and the native sleep deadline.
        if UIApplication.shared.applicationState == .active {
            loadBundledApp()
        } else {
            needsWebReload = true
        }
    }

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
            presentExternalURL(url)
            decisionHandler(.cancel)
            return
        }
        decisionHandler(.allow)
    }
}
