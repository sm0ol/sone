import AudioToolbox
import AVFoundation
@preconcurrency import Darwin
import Foundation
import ObjectiveC
import SoneDSP

/// Shared iOS and macOS audio host. App code owns audio session activation and
/// interruption policy. All graph and DSP control operations run on one queue.
public final class SoneNativeAudioEngine: @unchecked Sendable {
    public enum InitializationError: Error {
        case dspAllocationFailed
        case sampleArenaSetupFailed(Int32)
    }

    /// The host delivers web bridge updates on the main actor.
    @MainActor public var onTelemetry: ((SoneTelemetryPayload) -> Void)?
    @MainActor public var onSleepComplete: (() -> Void)?
    @MainActor public var onScopeFrame: ((String) -> Void)?

    private static let scopeFrames = Int(SONE_DSP_SCOPE_FRAMES)
    private let queue = DispatchQueue(label: "dev.srob.sone.audio-host", qos: .userInitiated)
    private let queueKey = DispatchSpecificKey<UInt8>()
    private var audioEngine = AVAudioEngine()
    private var sourceNode: AVAudioSourceNode?
    private var sourceSampleRate: Double = 0
    private var dsp: OpaquePointer?
    private var sampleArena: SoneSampleArena?
    private var configurationObserver: NSObjectProtocol?

    private var mix = SoneMixConfigPayload.defaultCConfig()
    private var settings = SonePlaybackSettings()
    private var sessionArc: SoneTelemetryPayload.SessionArc?
    private var hostVisible = true
    private var sleepTimer: DispatchSourceTimer?
    private var sleepDeadline: DispatchTime?
    private var idleTimer: DispatchSourceTimer?
    private var fadeDeadline = DispatchTime.now()
    private var cueDeadline = DispatchTime.now()

    private var pollTimer: DispatchSourceTimer?
    private var nextTelemetry = DispatchTime.now()
    private var deliveryPending = false
    private var scopeLeft = [Float](repeating: 0, count: scopeFrames)
    private var scopeRight = [Float](repeating: 0, count: scopeFrames)
    private static let meterCount = Int(SONE_MUSIC_METERS)
    private var musicMeters = [Float](repeating: 0, count: meterCount)
    private var scopePCM = [Int16](repeating: 0, count: scopeFrames * 2 + meterCount)

    public init(webRootURL: URL, seed: UInt64 = .random(in: UInt64.min...UInt64.max)) throws {
        guard let raw = sone_dsp_create(44_100, UInt32(truncatingIfNeeded: seed), UInt32(seed >> 32)) else {
            throw InitializationError.dspAllocationFailed
        }
        let arena = SoneSampleArena()
        let status = sone_dsp_set_sample_arena(raw, arena.buffer.baseAddress, UInt32(arena.buffer.count))
        guard status == Int32(SONE_OK.rawValue) else {
            sone_dsp_destroy(raw)
            throw InitializationError.sampleArenaSetupFailed(status)
        }

        dsp = raw
        sampleArena = arena
        queue.setSpecific(key: queueKey, value: 1)

        observeConfigurationChanges()

        SoneSampleBankLoader().load(webRootURL: webRootURL) { [weak self, queue] sample in
            // Decode runs independently. Only registration shares the control
            // queue, so its PCM and engine pointer remain valid through the copy.
            queue.sync { self?.register(sample) ?? false }
        }
    }

    deinit {
        onControlQueue { tearDown() }
    }

    /// Musical playback state. The graph can also run briefly for a fade or cue.
    public var isPlaying: Bool {
        onControlQueue { settings.isPlaying && audioEngine.isRunning }
    }

    public var isRunning: Bool {
        onControlQueue { audioEngine.isRunning }
    }

    /// Activate the platform audio session before starting playback on iOS.
    public func start(completion: (@MainActor @Sendable (Bool) -> Void)? = nil) {
        enqueue {
            $0.settings.isPlaying = true
            if $0.sleepTimer == nil { $0.scheduleSleepStop() }
            $0.cancelIdleStop()
            $0.publishConfig()
            $0.startGraphIfNeeded()
            let started = $0.audioEngine.isRunning
            if !started {
                $0.pauseSleepStop()
                $0.settings.isPlaying = false
                $0.publishConfig()
            }
            $0.updatePolling()
            if let completion {
                DispatchQueue.main.async { completion(started) }
            }
        }
    }

    public func stop() {
        enqueue {
            $0.pauseSleepStop()
            if $0.settings.isPlaying {
                $0.settings.isPlaying = false
                $0.fadeDeadline = .now() + .milliseconds(350)
                $0.publishConfig()
            }
            $0.updatePolling()
            $0.scheduleIdleStop()
        }
    }

    /// Stops immediately for interruptions or output loss, bypassing the user fade.
    /// A media services reset also replaces the invalid graph, keeping DSP configuration and samples.
    public func suspend(resetGraph: Bool = false) {
        onControlQueue {
            guard dsp != nil else { return }
            settings.isPlaying = false
            pauseSleepStop()
            fadeDeadline = .now()
            cueDeadline = .now()
            publishConfig()
            cancelIdleStop()
            audioEngine.stop()
            updatePolling()
            if resetGraph {
                removeConfigurationObserver()
                detachSourceNode()
                audioEngine = AVAudioEngine()
                observeConfigurationChanges()
            }
        }
    }

    /// A full snapshot restores defaults for omitted fields. A patch preserves
    /// them, including individual atmosphere levels and sculpt parameters.
    public func updateConfig(_ payload: SoneMixConfigPayload, isPatch: Bool = false) {
        enqueue { host in
            let previous = host.mix
            payload.fillCConfig(into: &host.mix, replacing: !isPatch)
            if previous.mode == host.mix.mode {
                host.mix.user_locked_key = previous.key_index != host.mix.key_index ? 1 : previous.user_locked_key
            } else {
                host.mix.user_locked_key = 0
            }
            host.publishConfig()
        }
    }

    public func updateConfig(json: Data, isPatch: Bool = false) throws {
        let payload = try JSONDecoder().decode(SoneMixConfigPayload.self, from: json)
        updateConfig(payload, isPatch: isPatch)
    }

    public func setHostVisible(_ visible: Bool) {
        enqueue {
            $0.hostVisible = visible
            $0.updatePolling()
        }
    }

    public func nextVariation() {
        enqueue { host in
            if let dsp = host.dsp { sone_dsp_next_variation(dsp) }
        }
    }

    public func triggerChime(_ kind: String = "focus-end") {
        let cue: SoneChimeKind = kind == "break-end" ? SONE_CHIME_BREAK_END : SONE_CHIME_FOCUS_END
        enqueue { host in
            guard let dsp = host.dsp else { return }
            host.publishConfig()
            host.startGraphIfNeeded()
            guard host.audioEngine.isRunning else { return }

            sone_dsp_trigger_chime(dsp, Int32(cue.rawValue))
            host.cueDeadline = .now() + .milliseconds(4_500)
            host.scheduleIdleStop()
            host.updatePolling()
        }
    }

    public func triggerFoley(_ kind: String) {
        let cue: SoneFoleyKind
        switch kind {
        case "mode": cue = SONE_FOLEY_MODE
        case "toggle": cue = SONE_FOLEY_TOGGLE
        case "skip": cue = SONE_FOLEY_SKIP
        case "stamp": cue = SONE_FOLEY_STAMP
        default: return
        }
        enqueue { host in
            guard let dsp = host.dsp else { return }
            host.publishConfig()
            host.startGraphIfNeeded()
            guard host.audioEngine.isRunning else { return }

            sone_dsp_trigger_foley(dsp, Int32(cue.rawValue))
            host.cueDeadline = max(host.cueDeadline, .now() + .milliseconds(350))
            host.scheduleIdleStop()
            host.updatePolling()
        }
    }

    public func setOutputRoute(_ route: String) {
        enqueue {
            $0.settings.outputRoute = SonePlaybackSettings.outputRoutes[route] ?? SONE_ROUTE_AUTO
            $0.publishConfig()
        }
    }

    public func setCircadianPhase(_ phase: String) {
        guard let value = SonePlaybackSettings.circadianPhases[phase] else { return }
        enqueue {
            $0.settings.circadianPhase = value
            $0.publishConfig()
        }
    }

    public func setMasterWarmth(_ tilt: Float) {
        guard tilt.isFinite else { return }
        enqueue {
            $0.settings.masterWarmth = min(1, max(-1, tilt))
            $0.publishConfig()
        }
    }

    public func setSleepFadeGain(_ gain: Float, remainingSec: Float = 0, windowSec: Float = 0) {
        guard gain.isFinite, remainingSec.isFinite, windowSec.isFinite else { return }
        enqueue {
            $0.settings.sleepFadeGain = min(1, max(0, gain))
            $0.settings.sleepRemainingSec = min(10800, max(0, remainingSec))
            $0.settings.sleepWindowSec = min(180, max(0, windowSec))
            $0.publishConfig()
            $0.scheduleSleepStop()
        }
    }

    // Interruptions can pause and resume entirely while the web view is asleep.
    private func pauseSleepStop() {
        if let deadline = sleepDeadline {
            let now = DispatchTime.now().uptimeNanoseconds
            let end = deadline.uptimeNanoseconds
            settings.sleepRemainingSec = end > now ? Float(end - now) / 1_000_000_000 : 0
        }
        sleepTimer?.cancel()
        sleepTimer = nil
        sleepDeadline = nil
    }

    // The DSP renders the fade. Release the graph even if the web view is suspended.
    private func scheduleSleepStop() {
        sleepTimer?.cancel()
        sleepTimer = nil
        sleepDeadline = nil
        guard settings.isPlaying, settings.sleepWindowSec > 0 else { return }
        let timer = DispatchSource.makeTimerSource(queue: queue)
        let deadline = DispatchTime.now() + Double(settings.sleepRemainingSec)
        sleepDeadline = deadline
        timer.schedule(deadline: deadline)
        timer.setEventHandler { [weak self] in
            guard let self, self.settings.isPlaying, self.sleepDeadline == deadline else { return }
            self.pauseSleepStop()
            self.settings.sleepFadeGain = 0
            self.settings.sleepRemainingSec = 0
            self.settings.sleepWindowSec = 0
            self.settings.isPlaying = false
            self.publishConfig()
            self.updatePolling()
            self.scheduleIdleStop()
            DispatchQueue.main.async { [weak self] in self?.onSleepComplete?() }
        }
        sleepTimer = timer
        timer.activate()
    }

    public func setSessionAge(_ seconds: Float) {
        guard seconds.isFinite else { return }
        enqueue {
            $0.settings.sessionAgeSeconds = max(seconds, 0)
            $0.publishConfig()
        }
    }

    public func setNeuralBypass(_ bypass: Bool) {
        enqueue {
            $0.settings.neuralBypass = bypass
            $0.publishConfig()
        }
    }

    /// A nil frequency clears its DSP override. The web timer can also supply
    /// its arc state so telemetry includes the corresponding phase and progress.
    public func setSessionArcOverrides(
        beatHz: Float?, neuralHz: Float?, sessionArc: SoneTelemetryPayload.SessionArc? = nil
    ) {
        let beat = beatHz.flatMap { $0.isFinite && $0 > 0 ? $0 : nil } ?? 0
        let neural = neuralHz.flatMap { $0.isFinite && $0 > 0 ? $0 : nil } ?? 0
        enqueue {
            $0.settings.arcBeatHz = beat
            $0.settings.arcNeuralHz = neural
            $0.sessionArc = sessionArc
            $0.publishConfig()
        }
    }

    public func resetSessionAge() {
        enqueue { host in
            guard let dsp = host.dsp else { return }
            host.settings.sessionAgeSeconds = 0
            host.publishConfig()
            sone_dsp_reset_session_age(dsp)
        }
    }

    /// Stops the render thread before freeing the DSP and its sample memory.
    /// The host cannot be restarted after shutdown.
    public func shutdown() {
        onControlQueue { tearDown() }
    }

    private func enqueue(_ action: @escaping @Sendable (SoneNativeAudioEngine) -> Void) {
        queue.async { [weak self] in
            guard let self, self.dsp != nil else { return }
            action(self)
        }
    }

    private func onControlQueue<T>(_ work: () -> T) -> T {
        if DispatchQueue.getSpecific(key: queueKey) != nil {
            return work()
        }
        return queue.sync(execute: work)
    }

    private func publishConfig() {
        guard let dsp else { return }
        var config = mix
        settings.fillCConfig(into: &config)
        sone_dsp_set_config(dsp, &config)
    }

    private func register(_ sample: SoneDecodedSample) -> Bool {
        guard let dsp else { return false }
        guard let channels = sample.pcm.floatChannelData else { return true }
        let stereo = sample.pcm.format.channelCount == 2
        let status = sone_dsp_register_sample(
            dsp, Int32(sample.bank.rawValue), sample.note, sample.velocity, sample.tuneCents,
            Float(sample.pcm.format.sampleRate), stereo ? 2 : 1, sample.pcm.frameLength,
            channels[0], stereo ? channels[1] : nil
        )
        return status != Int32(SONE_ERR_OUT_OF_MEMORY.rawValue)
    }

    private func startGraphIfNeeded() {
        guard let dsp, !audioEngine.isRunning else { return }
        let hardwareFormat = audioEngine.outputNode.outputFormat(forBus: 0)
        let rate = hardwareFormat.sampleRate
        guard rate > 0, hardwareFormat.channelCount > 0 else { return }

        if sourceNode == nil || sourceSampleRate != rate {
            audioEngine.stop()
            detachSourceNode()
            guard let format = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: rate,
                                             channels: 2, interleaved: false),
                  sone_dsp_set_sample_rate(dsp, Float(rate)) == Int32(SONE_OK.rawValue),
                  let node = SoneSourceNodeRender.makeNode(format: format, engine: dsp)
            else { return }

            publishConfig()
            audioEngine.attach(node)
            audioEngine.connect(node, to: audioEngine.mainMixerNode, format: format)
            sourceNode = node
            sourceSampleRate = rate
        }

        do {
            try audioEngine.start()
        } catch {
            NSLog("Sone audio engine start failed: %@", error.localizedDescription)
        }
    }

    private func rebuildAfterConfigurationChange() {
        guard dsp != nil else { return }
        audioEngine.stop()
        detachSourceNode()
        if settings.isPlaying || cueDeadline > .now() {
            startGraphIfNeeded()
            scheduleIdleStop()
        }
        updatePolling()
    }

    private func observeConfigurationChanges() {
        let engine = audioEngine
        // The notification arrives on an internal audio queue.
        configurationObserver = NotificationCenter.default.addObserver(
            forName: .AVAudioEngineConfigurationChange, object: engine, queue: nil
        ) { [weak self, weak engine, queue] _ in
            queue.async { [weak self, weak engine] in
                guard let self, let engine, self.audioEngine === engine else { return }
                self.rebuildAfterConfigurationChange()
            }
        }
    }

    private func removeConfigurationObserver() {
        guard let configurationObserver else { return }
        NotificationCenter.default.removeObserver(configurationObserver)
        self.configurationObserver = nil
    }

    private func detachSourceNode() {
        if let sourceNode {
            audioEngine.detach(sourceNode)
            self.sourceNode = nil
        }
        sourceSampleRate = 0
    }

    private func scheduleIdleStop() {
        cancelIdleStop()
        guard !settings.isPlaying, audioEngine.isRunning else { return }

        let timer = DispatchSource.makeTimerSource(queue: queue)
        timer.schedule(deadline: max(fadeDeadline, cueDeadline), leeway: .milliseconds(10))
        timer.setEventHandler { [weak self] in
            guard let self, !self.settings.isPlaying else { return }
            self.cancelIdleStop()
            self.audioEngine.stop()
            self.updatePolling()
        }
        idleTimer = timer
        timer.activate()
    }

    private func cancelIdleStop() {
        idleTimer?.cancel()
        idleTimer = nil
    }

    private var shouldPoll: Bool {
        dsp != nil && settings.isPlaying && hostVisible && audioEngine.isRunning
    }

    private func updatePolling() {
        guard shouldPoll else {
            pollTimer?.cancel()
            pollTimer = nil
            return
        }
        guard pollTimer == nil else { return }

        nextTelemetry = .now()
        let timer = DispatchSource.makeTimerSource(queue: queue)
        timer.schedule(deadline: .now(), repeating: .milliseconds(40), leeway: .milliseconds(4))
        timer.setEventHandler { [weak self] in self?.poll() }
        pollTimer = timer
        timer.activate()
    }

    private func poll() {
        guard let dsp, shouldPoll, !deliveryPending else { return }

        let now = DispatchTime.now()
        let telemetry: SoneTelemetryPayload?
        if now >= nextTelemetry {
            var snapshot = SoneTelemetry()
            snapshot.struct_size = UInt32(MemoryLayout<SoneTelemetry>.size)
            sone_dsp_get_telemetry(dsp, &snapshot)
            telemetry = SoneTelemetryPayload(snapshot, targetBeatHz: mix.binaural_beat_hz, sessionArc: sessionArc)
            nextTelemetry = max(nextTelemetry + .milliseconds(250), now + .milliseconds(200))
        } else {
            telemetry = nil
        }
        let scope = readScope(dsp)
        guard telemetry != nil || scope != nil else { return }

        // Keep at most one callback queued while the UI is busy. The DSP keeps
        // rendering and the next polling tick reads its newest scope frame.
        deliveryPending = true
        DispatchQueue.main.async { [weak self] in
            guard let self else { return }
            let deliver = self.onControlQueue {
                self.deliveryPending = false
                return self.shouldPoll
            }
            guard deliver else { return }
            if let telemetry { self.onTelemetry?(telemetry) }
            if let scope { self.onScopeFrame?(scope) }
        }
    }

    private func readScope(_ dsp: OpaquePointer) -> String? {
        let frames = Int(sone_dsp_read_scope(dsp, &scopeLeft, &scopeRight, UInt32(Self.scopeFrames)))
        guard frames == Self.scopeFrames else { return nil }

        for index in 0..<frames {
            scopePCM[index * 2] = Self.encodeSample(scopeLeft[index])
            scopePCM[index * 2 + 1] = Self.encodeSample(scopeRight[index])
        }
        // Preserve the stereo prefix for older web bundles. The ten trailing
        // values use the same little-endian encoding and foreground cadence.
        sone_dsp_read_music_meters(dsp, &musicMeters)
        for index in musicMeters.indices {
            scopePCM[frames * 2 + index] = Self.encodeSample(musicMeters[index])
        }
        return scopePCM.withUnsafeBytes { Data($0).base64EncodedString() }
    }

    private static func encodeSample(_ sample: Float) -> Int16 {
        guard sample.isFinite else { return 0 }
        let scaled = min(32767, max(-32768, (sample * 32768).rounded()))
        return Int16(scaled).littleEndian
    }

    private func tearDown() {
        guard let dsp else { return }
        removeConfigurationObserver()

        settings.isPlaying = false
        sleepTimer?.cancel()
        cancelIdleStop()
        pollTimer?.cancel()
        pollTimer = nil
        audioEngine.stop()
        detachSourceNode()

        self.dsp = nil
        sone_dsp_destroy(dsp)
        sampleArena = nil
    }
}

/// A Swift closure passed to the imported initializer adds an ARC retain and
/// release to each block invocation. Use the Objective-C initializer with a
/// Clang ABI block whose only capture is the raw DSP pointer.
private enum SoneSourceNodeRender {
    private typealias Invoke = @convention(c) (
        UnsafeRawPointer, UnsafeMutablePointer<ObjCBool>, UnsafePointer<AudioTimeStamp>,
        AVAudioFrameCount, UnsafeMutablePointer<AudioBufferList>
    ) -> OSStatus

    // Scalar captures need no copy/dispose helpers. AVAudioSourceNode copies
    // this stack block during initialization, so the descriptor stays static.
    private struct Block {
        let isa: UnsafeRawPointer
        let flags: Int32 = 0
        let reserved: Int32 = 0
        let invoke: Invoke
        let descriptor: UnsafeRawPointer
        let engine: OpaquePointer
    }

    private final class BlockDescriptor: @unchecked Sendable {
        let storage = UnsafeMutablePointer<(UInt, UInt)>.allocate(capacity: 1)

        init() { storage.initialize(to: (0, UInt(MemoryLayout<Block>.stride))) }
        deinit { storage.deallocate() }
    }

    private static let descriptor = BlockDescriptor()

    static func makeNode(format: AVAudioFormat, engine: OpaquePointer) -> AVAudioSourceNode? {
        typealias Allocate = @convention(c) (AnyClass, Selector) -> Unmanaged<AnyObject>?
        typealias Initialize = @convention(c) (
            UnsafeRawPointer, Selector, AVAudioFormat, UnsafeRawPointer
        ) -> Unmanaged<AVAudioSourceNode>?

        let allocSelector = sel_registerName("alloc")
        let initSelector = #selector(AVAudioSourceNode.init(format:renderBlock:))
        guard let allocMethod = class_getClassMethod(AVAudioSourceNode.self, allocSelector),
              let initMethod = class_getInstanceMethod(AVAudioSourceNode.self, initSelector)
        else { return nil }

        let allocate = unsafeBitCast(method_getImplementation(allocMethod), to: Allocate.self)
        let initialize = unsafeBitCast(method_getImplementation(initMethod), to: Initialize.self)
        guard let allocated = allocate(AVAudioSourceNode.self, allocSelector) else { return nil }

        // The Objective-C init method consumes alloc's reference and returns +1.
        return withUnsafePointer(to: &_NSConcreteStackBlock) { stackClass in
            let block = Block(
                isa: UnsafeRawPointer(stackClass), invoke: render,
                descriptor: UnsafeRawPointer(descriptor.storage), engine: engine
            )
            return withUnsafePointer(to: block) {
                initialize(allocated.toOpaque(), initSelector, format, UnsafeRawPointer($0))?.takeRetainedValue()
            }
        }
    }

    private static let render: Invoke = { block, isSilence, _, frames, bufferList in
        let engine = block.assumingMemoryBound(to: Block.self).pointee.engine
        let buffers = UnsafeMutableAudioBufferListPointer(bufferList)
        guard buffers.count == 2, let left = buffers[0].mData, let right = buffers[1].mData else {
            return kAudio_ParamError
        }

        isSilence.pointee = false
        sone_dsp_render(engine, nil, nil, left.assumingMemoryBound(to: Float.self),
                        right.assumingMemoryBound(to: Float.self), frames)
        return noErr
    }
}
