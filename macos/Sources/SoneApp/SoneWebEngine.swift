import AppKit
import Foundation
import Security
import WebKit

/// Owns the single persistent WKWebView running Sone's Web Audio engine and UI.
/// Because this webview lives independently of NSWindow visibility, closing the main window
/// keeps Sone playing seamlessly from the macOS menu bar with zero audio interruption.
@MainActor
final class SoneWebEngine: NSObject, WKScriptMessageHandler, WKNavigationDelegate, WKUIDelegate {
    let webView: WKWebView
    let state: SoneState
    var onStateUpdated: (() -> Void)?

    private var hostHidden = false
    private var lastOutputRoute = "auto"
    private var pendingCalls: [String] = []
    private var cloudObserver: NSObjectProtocol?
    private let cloudSyncKey = "sone.sync.v1"
    private let iCloudEntitled: Bool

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
        self.state = state
        self.iCloudEntitled = Self.checkICloudKVSEntitlement()

        let config = WKWebViewConfiguration()
        config.mediaTypesRequiringUserActionForPlayback = []
        config.websiteDataStore = .default()
        config.preferences.setValue(true, forKey: "allowFileAccessFromFileURLs")

        let schemeHandler = SoneSchemeHandler(webRootURL: webRootURL)
        config.setURLSchemeHandler(schemeHandler, forURLScheme: SoneSchemeHandler.scheme)

        let controller = WKUserContentController()
        config.userContentController = controller

        let view = WKWebView(frame: NSRect(x: 0, y: 0, width: 900, height: 780), configuration: config)
        view.setValue(false, forKey: "drawsBackground")
        view.allowsMagnification = false
        view.allowsBackForwardNavigationGestures = false

        self.webView = view
        super.init()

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
        if state.isBridgeReady { syncHostVisibility() }
    }

    private func syncHostVisibility() {
        evalBridge("window.__soneBridge?.setHostHidden?.(\(hostHidden ? "true" : "false"))")
    }

    func setAudioOutputRoute(_ route: String) {
        guard route != lastOutputRoute else { return }
        lastOutputRoute = route
        if state.isBridgeReady { syncOutputRoute() }
    }

    private func syncOutputRoute() {
        evalBridge("window.__soneBridge?.setAudioOutputRoute?.('\(lastOutputRoute)')")
    }

    func togglePlay() {
        evalBridge("window.__soneBridge?.togglePlay()")
    }

    func play() {
        evalBridge("window.__soneBridge?.play()")
    }

    func pause() {
        evalBridge("window.__soneBridge?.pause()")
    }

    func setMode(_ mode: SoneMode) {
        evalBridge("window.__soneBridge?.setMode('\(mode.rawValue)')")
    }

    func nextVariation() {
        evalBridge("window.__soneBridge?.nextVariation()")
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

        if msgType == "ready" {
            if !state.isBridgeReady { state.isBridgeReady = true }
            syncHostVisibility()
            syncOutputRoute()
            flushPendingCalls()
            syncICloudStatusAndPull()
        } else if msgType == "state", let payload {
            if !state.isBridgeReady { state.isBridgeReady = true }
            state.applySnapshot(payload)
            onStateUpdated?()
        } else if msgType == "cloudPush", let json = body["payload"] as? String, !json.isEmpty {
            saveCloudSnapshot(json)
        } else if msgType == "cloudPull" {
            syncICloudStatusAndPull()
        }
    }

    // MARK: - WKNavigationDelegate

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
