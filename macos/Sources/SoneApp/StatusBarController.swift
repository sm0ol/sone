import AppKit
import SwiftUI

/// Living macOS Menu Bar icon (`NSStatusItem`) + tactile Acoustic Print `NSPopover`.
/// Draws a crisp Retina template damped-sine wave that animates smoothly ONLY while playing
/// (0% idle CPU) and displays live monospaced timer digits beside the wave when timed.
@MainActor
final class StatusBarController: NSObject {
    private let statusItem: NSStatusItem
    private let popover: NSPopover
    private let state: SoneState
    private weak var engine: SoneWebEngine?
    private let onOpenWindow: () -> Void
    private let onOpenLab: () -> Void
    private let onQuit: () -> Void

    private var animTimer: Timer?
    private var phase: Double = 0
    private var lastTitle: String = ""

    init(
        state: SoneState,
        engine: SoneWebEngine,
        onOpenWindow: @escaping () -> Void,
        onOpenLab: @escaping () -> Void,
        onQuit: @escaping () -> Void
    ) {
        self.state = state
        self.engine = engine
        self.onOpenWindow = onOpenWindow
        self.onOpenLab = onOpenLab
        self.onQuit = onQuit

        self.statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
        self.popover = NSPopover()
        super.init()

        let contentView = SonePopoverView(
            state: state,
            onTogglePlay: { [weak engine] in engine?.togglePlay() },
            onSelectMode: { [weak engine] mode in engine?.setMode(mode) },
            onNextVariation: { [weak engine] in engine?.nextVariation() },
            onVolumeChange: { [weak engine] vol in engine?.setMasterVolume(vol) },
            onTogglePomodoro: { [weak engine] in engine?.togglePomodoro() },
            onOpenWindow: { [weak self] in
                self?.closePopover()
                onOpenWindow()
            },
            onOpenLab: { [weak self] in
                self?.closePopover()
                onOpenWindow()
                onOpenLab()
            },
            onQuit: onQuit
        )

        popover.behavior = .transient
        popover.animates = true
        popover.contentSize = NSSize(width: 316, height: 392)
        popover.contentViewController = NSHostingController(rootView: contentView)

        if let button = statusItem.button {
            button.target = self
            button.action = #selector(handleStatusClick(_:))
            button.sendAction(on: [.leftMouseUp, .rightMouseUp])
            button.imagePosition = .imageLeading
            button.toolTip = "Sone — Click for quick controls, right-click for menu"
        }

        refreshAppearance()
    }

    func refreshAppearance() {
        syncAnimationLoop()
        updateButtonImage()
        updateButtonTitle()
    }

    func closePopover() {
        if popover.isShown {
            popover.performClose(nil)
        }
    }

    private func syncAnimationLoop() {
        if state.isPlaying {
            if animTimer == nil {
                let timer = Timer(timeInterval: 1.0 / 15.0, repeats: true) { [weak self] _ in
                    Task { @MainActor [weak self] in
                        guard let self else { return }
                        self.phase += 0.24
                        if self.phase > Double.pi * 200 {
                            self.phase = 0
                        }
                        self.updateButtonImage()
                    }
                }
                RunLoop.main.add(timer, forMode: .common)
                animTimer = timer
            }
        } else {
            animTimer?.invalidate()
            animTimer = nil
            phase = 0
        }
    }

    private func updateButtonImage() {
        guard let button = statusItem.button else { return }
        button.image = renderWaveIcon(playing: state.isPlaying, phase: phase, pure: state.mode == .pure)
    }

    private func updateButtonTitle() {
        guard let button = statusItem.button else { return }
        let nextTitle: String
        if state.pausedForCall {
            nextTitle = " Call"
        } else if state.isTimedActive {
            nextTitle = " \(state.formattedTime)"
        } else {
            nextTitle = ""
        }

        if nextTitle == lastTitle { return }
        lastTitle = nextTitle

        if nextTitle.isEmpty {
            button.attributedTitle = NSAttributedString(string: "")
        } else {
            let font = NSFont.monospacedDigitSystemFont(ofSize: 11.5, weight: .regular)
            button.attributedTitle = NSAttributedString(
                string: nextTitle,
                attributes: [.font: font]
            )
        }
    }

    /// Crisp vector CoreGraphics template wave (22x16 pt) — auto-adapts to Light/Dark menu bars.
    private func renderWaveIcon(playing: Bool, phase: Double, pure: Bool) -> NSImage {
        let size = NSSize(width: 22, height: 16)
        let img = NSImage(size: size, flipped: false) { rect in
            guard let ctx = NSGraphicsContext.current?.cgContext else { return false }
            ctx.setStrokeColor(NSColor.black.cgColor)
            ctx.setLineCap(.round)
            ctx.setLineJoin(.round)
            ctx.setLineWidth(playing ? 1.55 : 1.25)

            let path = CGMutablePath()
            let left: CGFloat = 1.5
            let right: CGFloat = rect.width - 1.5
            let span = right - left
            let midY = rect.height * 0.5
            let steps = 44

            for i in 0...steps {
                let u = Double(i) / Double(steps)
                let x = left + CGFloat(u) * span
                let env = sin(u * .pi)
                let amp: Double
                let freq: Double

                if pure {
                    amp = playing ? 1.8 : 0.9
                    freq = 1.0
                } else {
                    let damp = exp(-u * 0.65)
                    amp = (playing ? 5.2 : 4.2) * damp
                    freq = 2.15
                }

                let y = midY + CGFloat(sin(u * freq * .pi * 2.0 - phase) * env * amp)
                if i == 0 {
                    path.move(to: CGPoint(x: x, y: y))
                } else {
                    path.addLine(to: CGPoint(x: x, y: y))
                }
            }

            ctx.addPath(path)
            ctx.strokePath()
            return true
        }
        img.isTemplate = true
        return img
    }

    @objc private func handleStatusClick(_ sender: NSStatusBarButton) {
        guard let event = NSApp.currentEvent else {
            togglePopover(sender)
            return
        }
        if event.type == .rightMouseUp || event.modifierFlags.contains(.control) {
            showContextMenu(sender)
        } else {
            togglePopover(sender)
        }
    }

    private func togglePopover(_ sender: NSStatusBarButton) {
        if popover.isShown {
            popover.performClose(sender)
        } else {
            NSApp.activate(ignoringOtherApps: true)
            popover.show(relativeTo: sender.bounds, of: sender, preferredEdge: .minY)
            popover.contentViewController?.view.window?.makeKey()
        }
    }

    private func showContextMenu(_ sender: NSStatusBarButton) {
        closePopover()
        let menu = NSMenu()

        let playItem = NSMenuItem(
            title: state.isPlaying ? "Pause Sone" : "Play Sone",
            action: #selector(menuTogglePlay),
            keyEquivalent: ""
        )
        playItem.target = self
        menu.addItem(playItem)

        if state.mode != .pure && state.isPlaying {
            let skipItem = NSMenuItem(
                title: "Next Variation",
                action: #selector(menuNextVariation),
                keyEquivalent: ""
            )
            skipItem.target = self
            menu.addItem(skipItem)
        }

        menu.addItem(.separator())

        for m in SoneMode.allCases {
            let item = NSMenuItem(
                title: "\(m.displayName) — \(m.shortCue)",
                action: #selector(menuSelectMode(_:)),
                keyEquivalent: ""
            )
            item.target = self
            item.representedObject = m.rawValue
            item.state = (m == state.mode) ? .on : .off
            menu.addItem(item)
        }

        menu.addItem(.separator())

        let openItem = NSMenuItem(title: "Open Sone Window", action: #selector(menuOpenWindow), keyEquivalent: "")
        openItem.target = self
        menu.addItem(openItem)

        let labItem = NSMenuItem(title: "Open The Lab", action: #selector(menuOpenLab), keyEquivalent: "")
        labItem.target = self
        menu.addItem(labItem)

        menu.addItem(.separator())

        let quitItem = NSMenuItem(title: "Quit Sone", action: #selector(menuQuit), keyEquivalent: "q")
        quitItem.target = self
        menu.addItem(quitItem)

        statusItem.menu = menu
        sender.performClick(nil)
        statusItem.menu = nil
    }

    @objc private func menuTogglePlay() { engine?.togglePlay() }
    @objc private func menuNextVariation() { engine?.nextVariation() }
    @objc private func menuOpenWindow() { onOpenWindow() }
    @objc private func menuOpenLab() { onOpenWindow(); onOpenLab() }
    @objc private func menuQuit() { onQuit() }

    @objc private func menuSelectMode(_ sender: NSMenuItem) {
        if let raw = sender.representedObject as? String, let mode = SoneMode(rawValue: raw) {
            engine?.setMode(mode)
        }
    }
}
