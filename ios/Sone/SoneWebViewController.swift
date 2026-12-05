import UIKit
import WebKit

@MainActor
final class SoneWebViewController: UIViewController, WKScriptMessageHandler, WKNavigationDelegate {
    private let state = SoneState()
    private let audioSession = AudioSessionCoordinator()
    private let nowPlaying = NowPlayingBridge()
    private let haptics = HapticBridge()

    private var webView: WKWebView!
    private var currentPaperHex: String = "#F1EDE4"
    private var isDarkSky: Bool = false

    override var preferredStatusBarStyle: UIStatusBarStyle {
        isDarkSky ? .lightContent : .darkContent
    }

    /// Defer the bottom Home Indicator gesture so dragging atmosphere faders near the bottom
    /// requires an intentional second swipe to return to the iOS Home Screen.
    override var preferredScreenEdgesDeferringSystemGestures: UIRectEdge {
        [.bottom]
    }

    private var terminateObserver: NSObjectProtocol?

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = UIColor(soneHex: currentPaperHex)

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
                self?.nowPlaying.clear()
            }
        }
    }

    private func configureBridges() {
        audioSession.onRequestPlay = { [weak self] in
            self?.callBridge("play()")
        }
        audioSession.onRequestPause = { [weak self] in
            self?.callBridge("pause()")
        }

        nowPlaying.onPlay = { [weak self] in
            self?.callBridge("play()")
        }
        nowPlaying.onPause = { [weak self] in
            self?.callBridge("pause()")
        }
        nowPlaying.onTogglePlay = { [weak self] in
            self?.callBridge("togglePlay()")
        }
        nowPlaying.onNextVariation = { [weak self] in
            self?.callBridge("nextVariation()")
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

        view.addSubview(wv)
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
            <p>Run <code>npm run ios:sync</code> in the project root before building in Xcode.</p>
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

        case "ready":
            nowPlaying.update(state: state)

        default:
            break
        }
    }

    private func applyState(_ payload: SoneStatePayload) {
        state.apply(payload)

        audioSession.updatePlayback(isPlaying: state.isPlaying)
        nowPlaying.update(state: state)

        if payload.paperBase != currentPaperHex {
            currentPaperHex = payload.paperBase
            let targetColor = UIColor(soneHex: currentPaperHex)
            UIView.animate(withDuration: 0.45) {
                self.view.backgroundColor = targetColor
            }
        }

        let nextDarkSky = state.isDarkSky
        if nextDarkSky != isDarkSky {
            isDarkSky = nextDarkSky
            setNeedsStatusBarAppearanceUpdate()
        }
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
