import AppKit
import WebKit

/// Transparent top-margin drag bar matching CSS `--mac-titlebar-inset: 26px`
/// so users can drag the cotton window cleanly without hijacking dials or dialogs.
private final class TitlebarDragView: NSView {
    override var mouseDownCanMoveWindow: Bool { true }

    override func mouseDown(with event: NSEvent) {
        if event.clickCount == 2 {
            let action = UserDefaults.standard.string(forKey: "AppleActionOnDoubleClick") ?? "Maximize"
            if action == "Minimize" {
                window?.miniaturize(nil)
            } else if action != "None" {
                window?.zoom(nil)
            }
            return
        }
        window?.performDrag(with: event)
    }
}

@MainActor
final class SoneWindowController: NSWindowController, NSWindowDelegate {
    var onVisibilityChanged: ((Bool) -> Void)?
    private var paperBase: String
    private let webView: WKWebView
    private var hasRevealedWebView = false
    private static let autosaveName = "SoneMainWindow"

    init(webView: WKWebView, paperBase: String) {
        self.webView = webView
        self.paperBase = paperBase

        let rect = NSRect(x: 0, y: 0, width: 920, height: 790)
        let style: NSWindow.StyleMask = [
            .titled,
            .closable,
            .miniaturizable,
            .resizable,
            .fullSizeContentView,
        ]

        let window = NSWindow(
            contentRect: rect,
            styleMask: style,
            backing: .buffered,
            defer: false
        )
        window.title = "Sone"
        window.titleVisibility = .hidden
        window.titlebarAppearsTransparent = true
        window.titlebarSeparatorStyle = .none
        window.appearance = NSAppearance(named: .aqua)
        window.isOpaque = true
        window.backgroundColor = NSColor(hex: paperBase)
        window.minSize = NSSize(width: 420, height: 660)
        window.isReleasedWhenClosed = false
        window.isMovableByWindowBackground = false
        window.collectionBehavior = [.fullScreenPrimary]

        let hasSavedFrame = UserDefaults.standard.string(forKey: "NSWindow Frame \(Self.autosaveName)") != nil
        window.setFrameAutosaveName(Self.autosaveName)

        let container = NSView(frame: rect)
        container.autoresizingMask = [.width, .height]

        webView.frame = container.bounds
        webView.autoresizingMask = [.width, .height]
        webView.alphaValue = 0.0
        container.addSubview(webView)

        // Exact 26pt drag band matching CSS `--mac-titlebar-inset: 26px`
        let dragBar = TitlebarDragView(frame: NSRect(x: 0, y: rect.height - 26, width: rect.width, height: 26))
        dragBar.autoresizingMask = [.width, .minYMargin]
        container.addSubview(dragBar)

        window.contentView = container
        if !hasSavedFrame {
            window.center()
        }

        super.init(window: window)
        window.delegate = self

        // Safety fallback so webView always reveals even if initial load is slow
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.35) { [weak self] in
            self?.revealWebView()
        }
    }

    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    func revealWebView() {
        guard !hasRevealedWebView else { return }
        hasRevealedWebView = true
        NSAnimationContext.runAnimationGroup { ctx in
            ctx.duration = 0.22
            webView.animator().alphaValue = 1.0
        }
    }

    func updatePaperColor(_ paperBase: String) {
        guard self.paperBase != paperBase else { return }
        self.paperBase = paperBase
        window?.backgroundColor = NSColor(hex: paperBase)
    }

    func showAndFocus() {
        NSApp.activate(ignoringOtherApps: true)
        if window?.isMiniaturized == true { window?.deminiaturize(nil) }
        window?.makeKeyAndOrderFront(nil)
        onVisibilityChanged?(false)
    }

    func windowShouldClose(_ sender: NSWindow) -> Bool {
        // Hide to Menu Bar instead of destroying the window so audio keeps playing uninterrupted
        sender.orderOut(nil)
        onVisibilityChanged?(true)
        return false
    }

    func windowDidMiniaturize(_ notification: Notification) {
        onVisibilityChanged?(true)
    }

    func windowDidDeminiaturize(_ notification: Notification) {
        onVisibilityChanged?(false)
    }

    func windowDidChangeOcclusionState(_ notification: Notification) {
        guard let window else { return }
        onVisibilityChanged?(!window.occlusionState.contains(.visible))
    }
}
