import AppKit
import SwiftUI

/// Living macOS Menu Bar icon (`NSStatusItem`) + tactile Acoustic Print `NSPopover`.
/// Opens silently over any Space WITHOUT popping up the main window, and dismisses
/// immediately on any click outside or Escape press.
@MainActor
final class StatusBarController: NSObject, NSPopoverDelegate {
    private let statusItem: NSStatusItem
    private let popover: NSPopover
    private let state: SoneState
    private weak var engine: SoneWebEngine?
    private let onOpenWindow: () -> Void
    private let onOpenLab: () -> Void
    private let onQuit: () -> Void

    private var animTimer: Timer?
    private static let frameCount = 26
    private var frameIndex = 0
    private lazy var standardFrames = makePlayingFrames(pure: false)
    private lazy var pureFrames = makePlayingFrames(pure: true)
    private lazy var pausedStandard = renderWaveIcon(playing: false, phase: 0, pure: false)
    private lazy var pausedPure = renderWaveIcon(playing: false, phase: 0, pure: true)
    private var lastIcon: (Bool, Bool, Int)?
    private var screensAsleep = false
    private var lastTitle: String = ""
    private var globalClickMonitor: Any?
    private var localKeyMonitor: Any?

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
        popover.delegate = self

        let hosting = NSHostingController(rootView: contentView)
        hosting.sizingOptions = [.preferredContentSize]
        popover.contentViewController = hosting

        if let button = statusItem.button {
            button.target = self
            button.action = #selector(handleStatusClick(_:))
            button.sendAction(on: [.leftMouseUp, .rightMouseUp])
            button.imagePosition = .imageLeading
            button.toolTip = "Sone — Click for quick controls, right-click for preferences"
        }

        let workspace = NSWorkspace.shared.notificationCenter
        workspace.addObserver(self, selector: #selector(screensDidSleep(_:)), name: NSWorkspace.screensDidSleepNotification, object: nil)
        workspace.addObserver(self, selector: #selector(screensDidWake(_:)), name: NSWorkspace.screensDidWakeNotification, object: nil)
        refreshAppearance()
    }

    func shutdown() {
        NSWorkspace.shared.notificationCenter.removeObserver(self)
        stopAnimation()
        closePopover()
    }

    @objc private func screensDidSleep(_ notification: Notification) {
        screensAsleep = true
        stopAnimation()
    }

    @objc private func screensDidWake(_ notification: Notification) {
        screensAsleep = false
        refreshAppearance()
    }

    func refreshAppearance() {
        syncAnimationLoop()
        updateButtonImage()
        updateButtonTitle()
    }

    func closePopover() {
        if state.isPopoverVisible { state.isPopoverVisible = false }
        removeDismissMonitors()
        if popover.isShown {
            popover.performClose(nil)
        }
    }

    func popoverDidClose(_ notification: Notification) {
        if state.isPopoverVisible { state.isPopoverVisible = false }
        removeDismissMonitors()
    }

    private func installDismissMonitors() {
        removeDismissMonitors()

        // Reliable click-outside dismissal across ALL other apps & Spaces without activating NSApp
        globalClickMonitor = NSEvent.addGlobalMonitorForEvents(
            matching: [.leftMouseDown, .rightMouseDown]
        ) { [weak self] _ in
            Task { @MainActor [weak self] in
                self?.closePopover()
            }
        }

        localKeyMonitor = NSEvent.addLocalMonitorForEvents(
            matching: [.keyDown, .leftMouseDown, .rightMouseDown]
        ) { [weak self] event in
            guard let self, self.popover.isShown else { return event }
            if event.type == .keyDown && event.keyCode == 53 { // Escape
                self.closePopover()
                return nil
            }
            if event.type == .leftMouseDown || event.type == .rightMouseDown {
                let popWin = self.popover.contentViewController?.view.window
                let btnWin = self.statusItem.button?.window
                if event.window != popWin && event.window != btnWin {
                    self.closePopover()
                }
            }
            return event
        }
    }

    private func removeDismissMonitors() {
        if let monitor = globalClickMonitor {
            NSEvent.removeMonitor(monitor)
            globalClickMonitor = nil
        }
        if let monitor = localKeyMonitor {
            NSEvent.removeMonitor(monitor)
            localKeyMonitor = nil
        }
    }

    private func syncAnimationLoop() {
        guard state.isPlaying, !screensAsleep else {
            stopAnimation()
            if !state.isPlaying { frameIndex = 0 }
            return
        }
        guard animTimer == nil else { return }
        let timer = Timer(timeInterval: 1.0 / 15.0, repeats: true) { [weak self] _ in
            MainActor.assumeIsolated {
                guard let self else { return }
                self.frameIndex = (self.frameIndex + 1) % Self.frameCount
                self.updateButtonImage()
            }
        }
        timer.tolerance = 0.02
        RunLoop.main.add(timer, forMode: .common)
        animTimer = timer
    }

    private func stopAnimation() {
        animTimer?.invalidate()
        animTimer = nil
    }

    private func makePlayingFrames(pure: Bool) -> [NSImage] {
        (0..<Self.frameCount).map { index in
            let phase = Double(index) * 2 * .pi / Double(Self.frameCount)
            return renderWaveIcon(playing: true, phase: phase, pure: pure)
        }
    }

    private func updateButtonImage() {
        guard let button = statusItem.button else { return }
        let playing = state.isPlaying
        let pure = state.mode == .pure
        let icon = (playing, pure, frameIndex)
        if let lastIcon, icon == lastIcon { return }
        if playing {
            button.image = pure ? pureFrames[frameIndex] : standardFrames[frameIndex]
        } else {
            button.image = pure ? pausedPure : pausedStandard
        }
        lastIcon = icon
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

    /// Retina-resolution CoreGraphics template wave (22x16 pt) — auto-adapts to Light/Dark menu bars.
    private func renderWaveIcon(playing: Bool, phase: Double, pure: Bool) -> NSImage {
        let size = NSSize(width: 22, height: 16)
        let scale: CGFloat = 2
        guard let ctx = CGContext(
            data: nil, width: Int(size.width * scale), height: Int(size.height * scale),
            bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpaceCreateDeviceRGB(),
            bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
        ) else { return NSImage(size: size) }
        ctx.scaleBy(x: scale, y: scale)
        ctx.setStrokeColor(NSColor.black.cgColor)
        ctx.setLineCap(.round)
        ctx.setLineJoin(.round)
        ctx.setLineWidth(playing ? 1.55 : 1.25)

        let path = CGMutablePath()
        let left: CGFloat = 1.5
        let right: CGFloat = size.width - 1.5
        let span = right - left
        let midY = size.height * 0.5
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
        guard let bitmap = ctx.makeImage() else { return NSImage(size: size) }
        let img = NSImage(cgImage: bitmap, size: size)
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
            closePopover()
        } else {
            // Do NOT call NSApp.activate here — keeps the main Sone window undisturbed until "Open" is clicked!
            popover.show(relativeTo: sender.bounds, of: sender, preferredEdge: .minY)
            state.isPopoverVisible = popover.isShown
            installDismissMonitors()
        }
    }

    private func showContextMenu(_ sender: NSStatusBarButton) {
        closePopover()
        let menu = NSMenu()

        let playItem = NSMenuItem(
            title: state.isPlaying ? "Pause Sone  (⌥⌘Space)" : "Play Sone  (⌥⌘Space)",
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

        let callItem = NSMenuItem(
            title: "Auto-Pause on Calls",
            action: #selector(menuToggleCallAutoPause),
            keyEquivalent: ""
        )
        callItem.target = self
        callItem.state = state.autoPauseOnCalls ? .on : .off
        menu.addItem(callItem)

        state.refreshLaunchAtLoginStatus()
        let loginItem = NSMenuItem(
            title: "Launch at Login",
            action: #selector(menuToggleLaunchAtLogin),
            keyEquivalent: ""
        )
        loginItem.target = self
        loginItem.state = state.launchAtLogin ? .on : .off
        menu.addItem(loginItem)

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

    @objc private func menuToggleCallAutoPause() {
        state.autoPauseOnCalls.toggle()
    }

    @objc private func menuToggleLaunchAtLogin() {
        state.setLaunchAtLogin(!state.launchAtLogin)
    }

    @objc private func menuSelectMode(_ sender: NSMenuItem) {
        if let raw = sender.representedObject as? String, let mode = SoneMode(rawValue: raw) {
            engine?.setMode(mode)
        }
    }
}
