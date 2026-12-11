import AppKit
import Foundation

@MainActor
final class AppDelegate: NSObject, NSApplicationDelegate, NSMenuDelegate {
    private let state = SoneState()
    private var engine: SoneWebEngine!
    private var windowController: SoneWindowController!
    private var statusBarController: StatusBarController!
    private var callMonitor: CallActivityMonitor!
    private let routeMonitor = AudioRouteMonitor()
    private var hotkeyManager: GlobalHotkeyManager!
    private var nowPlaying: NowPlayingController!

    private var pendingURLs: [URL] = []
    private var wasPlayingBeforeCall = false

    // Live-synced menu items
    private var appMenu: NSMenu?
    private var playMenu: NSMenu?
    private var autoPauseMenuItem: NSMenuItem?
    private var launchAtLoginMenuItem: NSMenuItem?
    private var playPauseMenuItem: NSMenuItem?
    private var nextVariationMenuItem: NSMenuItem?
    private var modeMenuItems: [SoneMode: NSMenuItem] = [:]

    func applicationDidFinishLaunching(_ notification: Notification) {
        NSApp.setActivationPolicy(.regular)

        let webRoot = resolveWebRootURL()
        engine = SoneWebEngine(state: state, webRootURL: webRoot)
        routeMonitor.start()
        engine.setAudioOutputRoute(routeMonitor.currentRoute)
        routeMonitor.onRouteChanged = { [weak self] previousRoute, newRoute in
            guard let self else { return }
            self.engine.setAudioOutputRoute(newRoute)
            // Respect Mac headphone-unplug convention: pause when headphones disconnect to built-in speakers
            if previousRoute == "headphones" && newRoute == "laptop" && self.state.isPlaying {
                self.engine.pause(silent: true)
            }
        }

        windowController = SoneWindowController(
            webView: engine.webView,
            paperBase: state.paperBase
        )

        engine.onFirstPaint = { [weak self] in
            self?.windowController.revealWebView()
        }

        windowController.onVisibilityChanged = { [weak engine] hidden in
            engine?.setHostHidden(hidden)
        }

        statusBarController = StatusBarController(
            state: state,
            engine: engine,
            onOpenWindow: { [weak self] in self?.windowController.showAndFocus() },
            onOpenLab: { [weak self] in self?.engine.openLab() },
            onOpenSettings: { [weak self] in
                self?.windowController.showAndFocus()
                self?.engine.openSettings()
            },
            onQuit: { NSApp.terminate(nil) }
        )

        nowPlaying = NowPlayingController(state: state, engine: engine)

        engine.onStateUpdated = { [weak self] in
            guard let self else { return }
            // Clear stale call-pause state if the user manually resumed playback
            if self.state.isPlaying && self.state.pausedForCall {
                self.state.pausedForCall = false
                self.wasPlayingBeforeCall = false
            }
            self.windowController.updatePaperColor(self.state.paperBase)
            self.statusBarController.refreshAppearance()
            self.nowPlaying.syncMetadata()
        }

        // Global hotkey: ⌃⌥Space toggles Play/Pause from anywhere
        hotkeyManager = GlobalHotkeyManager()
        hotkeyManager.registerTogglePlay { [weak self] in
            self?.engine.togglePlay(silent: true)
        }

        // CoreAudio microphone watcher: auto-pause during Zoom/Meet/Slack calls
        callMonitor = CallActivityMonitor()
        callMonitor.onMicActiveChanged = { [weak self] micActive in
            guard let self else { return }
            if micActive {
                if self.state.autoPauseOnCalls && self.state.isPlaying {
                    self.wasPlayingBeforeCall = true
                    self.state.pausedForCall = true
                    self.engine.pause(silent: true)
                    self.statusBarController.refreshAppearance()
                }
            } else {
                if self.wasPlayingBeforeCall {
                    self.wasPlayingBeforeCall = false
                    self.state.pausedForCall = false
                    if self.state.autoPauseOnCalls && !self.state.isPlaying {
                        self.engine.play(silent: true)
                    }
                    self.statusBarController.refreshAppearance()
                } else if self.state.pausedForCall {
                    self.state.pausedForCall = false
                    self.statusBarController.refreshAppearance()
                }
            }
        }
        callMonitor.start()

        buildMainMenu()
        windowController.showAndFocus()
        for url in pendingURLs { handleDeepLink(url) }
        pendingURLs.removeAll()
    }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        windowController.showAndFocus()
        return true
    }

    func application(_ application: NSApplication, open urls: [URL]) {
        guard engine != nil, windowController != nil else {
            pendingURLs.append(contentsOf: urls)
            return
        }
        for url in urls {
            handleDeepLink(url)
        }
    }

    func applicationWillTerminate(_ notification: Notification) {
        statusBarController?.shutdown()
        callMonitor?.stop()
        routeMonitor.stop()
        hotkeyManager?.unregister()
        engine?.shutdown()
    }

    private func handleDeepLink(_ url: URL) {
        guard url.scheme?.lowercased() == "sone" else { return }
        let host = (url.host ?? "").lowercased()
        let pathParts = url.pathComponents
            .filter { $0 != "/" }
            .map { $0.lowercased() }

        switch host {
        case "play":
            engine.play(silent: true)
        case "pause":
            engine.pause(silent: true)
        case "toggle":
            engine.togglePlay(silent: true)
        case "next":
            engine.nextVariation(silent: true)
        case "lab":
            windowController.showAndFocus()
            engine.openLab()
        case "settings":
            windowController.showAndFocus()
            engine.openSettings()
        case "mode":
            if let token = pathParts.first, let mode = resolveModeToken(token) {
                engine.setMode(mode, silent: true)
                if !state.isPlaying {
                    engine.play(silent: true)
                }
            }
        default:
            if let mode = resolveModeToken(host) {
                engine.setMode(mode, silent: true)
                if !state.isPlaying {
                    engine.play(silent: true)
                }
            } else {
                windowController.showAndFocus()
            }
        }
    }

    private func resolveModeToken(_ token: String) -> SoneMode? {
        switch token {
        case "pure": return .pure
        case "relax", "drift": return .relax
        case "focus", "steady": return .focus
        case "adhd-beta", "pulse", "beta": return .adhdBeta
        case "adhd-gamma", "lucid", "gamma": return .adhdGamma
        default: return nil
        }
    }

    private func resolveWebRootURL() -> URL {
        // 1. Standard bundled Sone.app/Contents/Resources/web
        if let resourceURL = Bundle.main.resourceURL {
            let bundled = resourceURL.appendingPathComponent("web", isDirectory: true)
            if FileManager.default.fileExists(atPath: bundled.appendingPathComponent("index.html").path) {
                return bundled
            }
        }
        // 2. Fallback for direct `swift run` from repo root or macos/
        let cwd = URL(fileURLWithPath: FileManager.default.currentDirectoryPath)
        for candidate in [
            cwd.appendingPathComponent("dist", isDirectory: true),
            cwd.deletingLastPathComponent().appendingPathComponent("dist", isDirectory: true),
        ] {
            if FileManager.default.fileExists(atPath: candidate.appendingPathComponent("index.html").path) {
                return candidate
            }
        }
        return cwd.appendingPathComponent("dist", isDirectory: true)
    }

    private func buildMainMenu() {
        let mainMenu = NSMenu()

        // Sone App Menu
        let appMenuItem = NSMenuItem()
        mainMenu.addItem(appMenuItem)
        let appMenu = NSMenu(title: "Sone")
        appMenu.delegate = self
        self.appMenu = appMenu
        appMenu.addItem(withTitle: "About Sone", action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)), keyEquivalent: "")
        appMenu.addItem(.separator())

        let settingsItem = NSMenuItem(title: "Settings…", action: #selector(menuOpenSettings), keyEquivalent: ",")
        settingsItem.target = self
        appMenu.addItem(settingsItem)

        let labItem = NSMenuItem(title: "Open The Lab", action: #selector(menuOpenLab), keyEquivalent: "l")
        labItem.target = self
        appMenu.addItem(labItem)

        appMenu.addItem(.separator())

        let callItem = NSMenuItem(title: "Auto-Pause on Calls", action: #selector(menuToggleCallAutoPause(_:)), keyEquivalent: "")
        callItem.target = self
        callItem.state = state.autoPauseOnCalls ? .on : .off
        appMenu.addItem(callItem)
        self.autoPauseMenuItem = callItem

        let loginItem = NSMenuItem(title: "Launch at Login", action: #selector(menuToggleLaunchAtLogin(_:)), keyEquivalent: "")
        loginItem.target = self
        loginItem.state = state.launchAtLogin ? .on : .off
        appMenu.addItem(loginItem)
        self.launchAtLoginMenuItem = loginItem

        appMenu.addItem(.separator())
        appMenu.addItem(withTitle: "Hide Sone", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
        let hideOthers = appMenu.addItem(withTitle: "Hide Others", action: #selector(NSApplication.hideOtherApplications(_:)), keyEquivalent: "h")
        hideOthers.keyEquivalentModifierMask = [.command, .option]
        appMenu.addItem(withTitle: "Show All", action: #selector(NSApplication.unhideAllApplications(_:)), keyEquivalent: "")
        appMenu.addItem(.separator())
        appMenu.addItem(withTitle: "Quit Sone", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        appMenuItem.submenu = appMenu

        // Playback Menu
        let playMenuItem = NSMenuItem()
        mainMenu.addItem(playMenuItem)
        let playMenu = NSMenu(title: "Playback")
        playMenu.delegate = self
        playMenu.autoenablesItems = false
        self.playMenu = playMenu

        let toggleItem = NSMenuItem(title: "Play", action: #selector(menuTogglePlay), keyEquivalent: ".")
        toggleItem.target = self
        playMenu.addItem(toggleItem)
        self.playPauseMenuItem = toggleItem

        let skipItem = NSMenuItem(title: "Next Variation", action: #selector(menuNextVariation), keyEquivalent: "]")
        skipItem.target = self
        playMenu.addItem(skipItem)
        self.nextVariationMenuItem = skipItem

        playMenu.addItem(.separator())
        modeMenuItems.removeAll()
        for (idx, mode) in SoneMode.allCases.enumerated() {
            let item = NSMenuItem(
                title: "\(mode.displayName) — \(mode.shortCue)",
                action: #selector(menuSelectMode(_:)),
                keyEquivalent: "\(idx + 1)"
            )
            item.target = self
            item.representedObject = mode.rawValue
            item.state = (mode == state.mode) ? .on : .off
            playMenu.addItem(item)
            modeMenuItems[mode] = item
        }
        playMenuItem.submenu = playMenu

        // Edit Menu (enables ⌘C / ⌘V / ⌘A inside Lab Mix Name & Sync Phrase inputs)
        let editMenuItem = NSMenuItem()
        mainMenu.addItem(editMenuItem)
        let editMenu = NSMenu(title: "Edit")
        editMenu.addItem(withTitle: "Undo", action: Selector(("undo:")), keyEquivalent: "z")
        editMenu.addItem(withTitle: "Redo", action: Selector(("redo:")), keyEquivalent: "Z")
        editMenu.addItem(.separator())
        editMenu.addItem(withTitle: "Cut", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
        editMenu.addItem(withTitle: "Copy", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
        editMenu.addItem(withTitle: "Paste", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
        editMenu.addItem(withTitle: "Select All", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
        editMenuItem.submenu = editMenu

        // View Menu
        let viewMenuItem = NSMenuItem()
        mainMenu.addItem(viewMenuItem)
        let viewMenu = NSMenu(title: "View")
        let fullScreenItem = viewMenu.addItem(
            withTitle: "Enter Full Screen",
            action: #selector(NSWindow.toggleFullScreen(_:)),
            keyEquivalent: "f"
        )
        fullScreenItem.keyEquivalentModifierMask = [.command, .control]
        viewMenuItem.submenu = viewMenu

        // Window Menu
        let windowMenuItem = NSMenuItem()
        mainMenu.addItem(windowMenuItem)
        let windowMenu = NSMenu(title: "Window")
        let showItem = NSMenuItem(title: "Show Sone", action: #selector(menuShowWindow), keyEquivalent: "0")
        showItem.target = self
        windowMenu.addItem(showItem)
        windowMenu.addItem(withTitle: "Close to Menu Bar", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
        windowMenu.addItem(withTitle: "Minimize", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
        windowMenuItem.submenu = windowMenu
        NSApp.windowsMenu = windowMenu

        NSApp.mainMenu = mainMenu
    }

    // MARK: - NSMenuDelegate

    func menuNeedsUpdate(_ menu: NSMenu) {
        if menu === appMenu {
            autoPauseMenuItem?.state = state.autoPauseOnCalls ? .on : .off
            state.refreshLaunchAtLoginStatus()
            launchAtLoginMenuItem?.state = state.launchAtLogin ? .on : .off
        } else if menu === playMenu {
            playPauseMenuItem?.title = state.isPlaying ? "Pause" : "Play"
            nextVariationMenuItem?.isEnabled = state.mode != .pure
            for (mode, item) in modeMenuItems {
                item.state = (mode == state.mode) ? .on : .off
            }
        }
    }

    @objc private func menuOpenSettings() {
        windowController.showAndFocus()
        engine.openSettings()
    }

    @objc private func menuOpenLab() {
        windowController.showAndFocus()
        engine.openLab()
    }

    @objc private func menuToggleCallAutoPause(_ sender: NSMenuItem) {
        state.autoPauseOnCalls.toggle()
        sender.state = state.autoPauseOnCalls ? .on : .off
    }

    @objc private func menuToggleLaunchAtLogin(_ sender: NSMenuItem) {
        state.setLaunchAtLogin(!state.launchAtLogin)
        sender.state = state.launchAtLogin ? .on : .off
    }

    @objc private func menuTogglePlay() {
        engine.togglePlay()
    }

    @objc private func menuNextVariation() {
        guard state.mode != .pure else { return }
        engine.nextVariation()
    }

    @objc private func menuShowWindow() {
        windowController.showAndFocus()
    }

    @objc private func menuSelectMode(_ sender: NSMenuItem) {
        if let raw = sender.representedObject as? String, let mode = SoneMode(rawValue: raw) {
            engine.setMode(mode)
        }
    }
}
