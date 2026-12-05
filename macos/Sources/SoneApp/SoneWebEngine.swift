import AppKit
import Foundation
import WebKit

/// Owns the single persistent WKWebView running Sone's Web Audio engine and UI.
/// Because this webview lives independently of NSWindow visibility, closing the main window
/// keeps Sone playing seamlessly from the macOS menu bar with zero audio interruption.
@MainActor
final class SoneWebEngine: NSObject, WKScriptMessageHandler, WKNavigationDelegate, WKUIDelegate {
    let webView: WKWebView
    let state: SoneState
    var onStateUpdated: (() -> Void)?

    private var pendingCalls: [String] = []

    init(state: SoneState, webRootURL: URL) {
        self.state = state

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
    }

    func shutdown() {
        webView.configuration.userContentController.removeScriptMessageHandler(forName: "sone")
    }

    // MARK: - Native -> Web Commands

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
            state.isBridgeReady = true
            flushPendingCalls()
        } else if msgType == "state", let payload {
            state.isBridgeReady = true
            state.applySnapshot(payload)
            onStateUpdated?()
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
