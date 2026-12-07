import AppKit
import WebKit

/// Transparent top-margin drag bar so users can drag the borderless cotton window
/// smoothly from the 28pt titlebar band without ever hijacking rotary dial or fader drags.
private final class TitlebarDragView: NSView {
    override var mouseDownCanMoveWindow: Bool { true }

    override func mouseDown(with event: NSEvent) {
        if event.clickCount == 2 {
            window?.zoom(nil)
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
        window.isOpaque = true
        window.backgroundColor = NSColor(hex: paperBase)
        window.minSize = NSSize(width: 420, height: 660)
        window.isReleasedWhenClosed = false
        window.isMovableByWindowBackground = false
        window.collectionBehavior = [.fullScreenPrimary]
        window.setFrameAutosaveName("SoneMainWindow")

        let container = NSView(frame: rect)
        container.autoresizingMask = [.width, .height]

        webView.frame = container.bounds
        webView.autoresizingMask = [.width, .height]
        container.addSubview(webView)

        // Subtle 28pt full-width top drag zone over the empty cotton titlebar margin
        let dragBar = TitlebarDragView(frame: NSRect(x: 0, y: rect.height - 28, width: rect.width, height: 28))
        dragBar.autoresizingMask = [.width, .minYMargin]
        container.addSubview(dragBar)

        window.contentView = container
        window.center()

        super.init(window: window)
        window.delegate = self
    }

    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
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
