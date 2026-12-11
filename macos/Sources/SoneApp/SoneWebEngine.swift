import AppKit
import CoreText
import Foundation
import Security
import SoneAudioHost
import UserNotifications
import WebKit

/// WKWebView subclass that strips browser-wrapper context menu items like "Reload".
private final class SoneWKWebView: WKWebView {
    override func willOpenMenu(_ menu: NSMenu, with event: NSEvent) {
        super.willOpenMenu(menu, with: event)
        for item in menu.items {
            let id = item.identifier?.rawValue ?? ""
            if id == "WKMenuItemIdentifierReload"
                || id == "WKMenuItemIdentifierGoBack"
                || id == "WKMenuItemIdentifierGoForward"
                || item.title == "Reload"
            {
                menu.removeItem(item)
            }
        }
    }
}

/// Owns Sone's native audio host and persistent WKWebView UI.
/// Because this webview lives independently of NSWindow visibility, closing the main window
/// keeps Sone playing seamlessly from the macOS menu bar with zero audio interruption.
@MainActor
final class SoneWebEngine: NSObject, WKScriptMessageHandler, WKNavigationDelegate, WKUIDelegate {
    let webView: WKWebView
    let state: SoneState
    var onStateUpdated: (() -> Void)?
    var onFirstPaint: (() -> Void)?

    private let nativeAudio: SoneNativeAudioEngine?
    private var scopeRequested = true
    private var playbackRevision = 0
    private var hostHidden = false
    private var didReportFirstPaint = false
    private var lastOutputRoute = "auto"
    private var pendingCalls: [String] = []
    private var cloudObserver: NSObjectProtocol?
    private let cloudSyncKey = "sone.sync.v1"
    private let iCloudEntitled: Bool
    private let hasBundleIdentifier: Bool

    private static func registerBundledFonts(in webRoot: URL) {
        let fonts = webRoot.appendingPathComponent("fonts", isDirectory: true)
        guard let files = try? FileManager.default.contentsOfDirectory(at: fonts, includingPropertiesForKeys: nil) else { return }
        for file in files where file.pathExtension.lowercased() == "ttf" {
            CTFontManagerRegisterFontsForURL(file as CFURL, .process, nil)
        }
    }

    private static func checkICloudKVSEntitlement() -> Bool {
        guard let task = SecTaskCreateFromSelf(nil) else { return false }
        let val = SecTaskCopyValueForEntitlement(
            task,
            "com.apple.developer.ubiquity-kvstore-identifier" as CFString,
            nil
        )
        return val != nil
    }

    init(state: SoneState, webRootURL: URL) {
        Self.registerBundledFonts(in: webRootURL)
        self.state = state
        self.iCloudEntitled = Self.checkICloudKVSEntitlement()
        self.hasBundleIdentifier = Bundle.main.bundleIdentifier != nil
        do {
            nativeAudio = try SoneNativeAudioEngine(webRootURL: webRootURL)
        } catch {
            nativeAudio = nil
            NSLog("Sone native audio initialization failed: %@", error.localizedDescription)
        }

        let config = WKWebViewConfiguration()
        config.mediaTypesRequiringUserActionForPlayback = []
        config.websiteDataStore = .default()

        let schemeHandler = SoneSchemeHandler(webRootURL: webRootURL)
        config.setURLSchemeHandler(schemeHandler, forURLScheme: SoneSchemeHandler.scheme)

        let controller = WKUserContentController()
        controller.addUserScript(WKUserScript(
            source: "window.__SONE_PLATFORM__ = 'macos'; window.__SONE_NATIVE_AUDIO__ = \(nativeAudio != nil);",
            injectionTime: .atDocumentStart,
            forMainFrameOnly: true
        ))
        config.userContentController = controller

        let view = SoneWKWebView(frame: NSRect(x: 0, y: 0, width: 900, height: 780), configuration: config)
        view.setValue(false, forKey: "drawsBackground")
        view.allowsMagnification = false
        view.allowsBackForwardNavigationGestures = false

        self.webView = view
        super.init()

        nativeAudio?.onSleepComplete = { [weak self] in
            self?.sendNativePlaybackState(false)
        }
        nativeAudio?.onTelemetry = { [weak self] telemetry in
            guard let data = try? JSONEncoder().encode(telemetry) else { return }
            let json = String(decoding: data, as: UTF8.self)
            self?.webView.evaluateJavaScript("window.__soneNativeAudioBridge?.onTelemetry(\(json))", completionHandler: nil)
        }
        nativeAudio?.onScopeFrame = { [weak self] base64 in
            self?.webView.evaluateJavaScript("window.__soneNativeAudioBridge?.onScope('\(base64)')", completionHandler: nil)
        }
        controller.add(self, name: "sone")
        view.navigationDelegate = self
        view.uiDelegate = self
        view.load(URLRequest(url: SoneSchemeHandler.entryURL))

        if iCloudEntitled {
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
    }

    func shutdown() {
        playbackRevision += 1
        nativeAudio?.shutdown()
        if let obs = cloudObserver {
            NotificationCenter.default.removeObserver(obs)
            cloudObserver = nil
        }
        webView.configuration.userContentController.removeScriptMessageHandler(forName: "sone")
    }

    private func syncICloudStatusAndPull() {
        let available = iCloudEntitled && (FileManager.default.ubiquityIdentityToken != nil)
        evalBridge("window.__soneBridge?.setICloudAvailable(\(available ? "true" : "false"))")
        if available {
            NSUbiquitousKeyValueStore.default.synchronize()
            pushCurrentCloudSnapshotToWeb()
        }
    }

    private func pushCurrentCloudSnapshotToWeb() {
        guard iCloudEntitled,
              let raw = NSUbiquitousKeyValueStore.default.string(forKey: cloudSyncKey),
              !raw.isEmpty,
              let data = raw.data(using: .utf8) else {
            return
        }
        let b64 = data.base64EncodedString()
        evalBridge("window.__soneBridge?.receiveCloudSnapshot('\(b64)')")
    }

    private func saveCloudSnapshot(_ json: String) {
        guard iCloudEntitled, FileManager.default.ubiquityIdentityToken != nil else { return }
        NSUbiquitousKeyValueStore.default.set(json, forKey: cloudSyncKey)
        NSUbiquitousKeyValueStore.default.synchronize()
    }

    // MARK: - Native -> Web Commands

    func setHostHidden(_ hidden: Bool) {
        guard hidden != hostHidden else { return }
        hostHidden = hidden
        updateNativeVisibility()
        if state.isBridgeReady { syncHostVisibility() }
    }

    private func syncHostVisibility() {
        evalBridge("window.__soneBridge?.setHostHidden?.(\(hostHidden ? "true" : "false"))")
    }

    func setAudioOutputRoute(_ route: String) {
        guard route != lastOutputRoute else { return }
        lastOutputRoute = route
        nativeAudio?.setOutputRoute(route)
        if state.isBridgeReady { syncOutputRoute() }
    }

    private func syncOutputRoute() {
        evalBridge("window.__soneBridge?.setAudioOutputRoute?.('\(lastOutputRoute)')")
    }

    func togglePlay(silent: Bool = false) {
        evalBridge("window.__soneBridge?.togglePlay(\(silent ? "true" : "false"))")
    }

    func play(silent: Bool = false) {
        evalBridge("window.__soneBridge?.play(\(silent ? "true" : "false"))")
    }

    func pause(silent: Bool = false) {
        evalBridge("window.__soneBridge?.pause(\(silent ? "true" : "false"))")
    }

    func setMode(_ mode: SoneMode, silent: Bool = false) {
        evalBridge("window.__soneBridge?.setMode('\(mode.rawValue)', \(silent ? "true" : "false"))")
    }

    func nextVariation(silent: Bool = false) {
        evalBridge("window.__soneBridge?.nextVariation(\(silent ? "true" : "false"))")
    }

    func setMasterVolume(_ volume: Double) {
        let clamped = max(0.0, min(1.0, volume))
        evalBridge(String(format: "window.__soneBridge?.setMasterVolume(%.4f)", clamped))
    }

    func togglePomodoro() {
        evalBridge("window.__soneBridge?.togglePomodoro()")
    }

    func openLab() {
        evalBridge("window.__soneBridge?.openLab()")
    }

    func openSettings() {
        evalBridge("window.__soneBridge?.openSettings?.()")
    }

    private func syncNotificationPermission() {
        guard hasBundleIdentifier else { return }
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
                self?.evalBridge("window.__soneBridge?.setNotificationPermission?.('\(status)')")
            }
        }
    }

    private func requestNotificationPermission() {
        guard hasBundleIdentifier else { return }
        UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound]) { [weak self] granted, _ in
            let status = granted ? "granted" : "denied"
            Task { @MainActor [weak self] in
                self?.evalBridge("window.__soneBridge?.setNotificationPermission?.('\(status)')")
            }
        }
    }

    private func postLocalNotification(title: String, body: String, silent: Bool) {
        guard hasBundleIdentifier else { return }
        let content = UNMutableNotificationContent()
        content.title = title
        content.body = body
        if !silent { content.sound = .default }
        let request = UNNotificationRequest(
            identifier: "sone.timer.\(UUID().uuidString)",
            content: content,
            trigger: nil
        )
        UNUserNotificationCenter.current().add(request, withCompletionHandler: nil)
    }

    private func evalBridge(_ js: String) {
        if !state.isBridgeReady {
            pendingCalls.append(js)
            return
        }
        webView.evaluateJavaScript(js, completionHandler: nil)
    }

    private func flushPendingCalls() {
        guard !pendingCalls.isEmpty else { return }
        let queue = pendingCalls
        pendingCalls.removeAll()
        for js in queue {
            webView.evaluateJavaScript(js, completionHandler: nil)
        }
    }

    // MARK: - WKScriptMessageHandler (Web -> Native)

    func userContentController(
        _ userContentController: WKUserContentController,
        didReceive message: WKScriptMessage
    ) {
        guard message.name == "sone", let body = message.body as? [String: Any] else { return }
        let msgType = body["type"] as? String ?? ""
        let payload = body["payload"] as? [String: Any]

        if msgType == "nativeAudio", let action = body["action"] as? String {
            handleNativeAudio(action, payload: payload ?? [:])
        } else if msgType == "ready" {
            if !state.isBridgeReady { state.isBridgeReady = true }
            syncHostVisibility()
            syncOutputRoute()
            flushPendingCalls()
            syncICloudStatusAndPull()
            syncNotificationPermission()
        } else if msgType == "state", let payload {
            if !state.isBridgeReady { state.isBridgeReady = true }
            state.applySnapshot(payload)
            onStateUpdated?()
        } else if msgType == "copyMixLink", let link = body["url"] as? String,
                  link.hasPrefix("https://sone.audio/?") {
            NSPasteboard.general.clearContents()
            NSPasteboard.general.setString(link, forType: .string)
        } else if msgType == "cloudPush", let json = body["payload"] as? String, !json.isEmpty {
            saveCloudSnapshot(json)
        } else if msgType == "cloudPull" {
            syncICloudStatusAndPull()
        } else if msgType == "requestNotificationPermission" {
            requestNotificationPermission()
        } else if msgType == "notify", let title = body["title"] as? String, let text = body["body"] as? String {
            postLocalNotification(title: title, body: text, silent: body["silent"] as? Bool ?? false)
        }
    }

    private func updateNativeVisibility() {
        nativeAudio?.setHostVisible(scopeRequested && !hostHidden)
    }

    private func sendNativePlaybackState(_ isPlaying: Bool) {
        let state = isPlaying ? "true" : "false"
        webView.evaluateJavaScript(
            "window.__soneNativeAudioBridge?.onState({ isPlaying: \(state), ready: true })",
            completionHandler: nil
        )
    }

    private func handleNativeAudio(_ action: String, payload: [String: Any]) {
        guard let nativeAudio else { return }
        switch action {
        case "start":
            playbackRevision += 1
            let revision = playbackRevision
            nativeAudio.start { [weak self] started in
                guard let self, self.playbackRevision == revision else { return }
                self.sendNativePlaybackState(started)
            }
        case "stop":
            playbackRevision += 1
            nativeAudio.stop()
            sendNativePlaybackState(false)
        case "updateConfig":
            guard let config = payload["config"] as? [String: Any],
                  let data = try? JSONSerialization.data(withJSONObject: config) else { return }
            do {
                try nativeAudio.updateConfig(json: data, isPatch: payload["isPatch"] as? Bool ?? false)
            } catch {
                NSLog("Sone native audio config rejected: %@", error.localizedDescription)
            }
        case "setHostVisible":
            if let visible = payload["visible"] as? Bool {
                scopeRequested = visible
                updateNativeVisibility()
            }
        case "nextVariation":
            nativeAudio.nextVariation()
        case "triggerChime":
            nativeAudio.triggerChime(payload["kind"] as? String ?? "focus-end")
        case "triggerFoley":
            if let kind = payload["kind"] as? String { nativeAudio.triggerFoley(kind) }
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

    // MARK: - WKNavigationDelegate

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        guard !didReportFirstPaint else { return }
        didReportFirstPaint = true
        onFirstPaint?()
    }

    func webView(
        _ webView: WKWebView,
        decidePolicyFor navigationAction: WKNavigationAction,
        decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
    ) {
        if let url = navigationAction.request.url {
            if url.scheme == SoneSchemeHandler.scheme || url.scheme == "about" || url.scheme == "blob" {
                decisionHandler(.allow)
                return
            }
            if navigationAction.navigationType == .linkActivated {
                NSWorkspace.shared.open(url)
                decisionHandler(.cancel)
                return
            }
        }
        decisionHandler(.allow)
    }
}
