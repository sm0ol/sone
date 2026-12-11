/**
 * Sone DSP AudioWorklet host.
 *
 * Runs the zero-import C++20 DSP core (public/audio/sone-dsp.wasm) on the audio
 * render thread. The main thread compiles the WebAssembly.Module once and passes
 * it in `processorOptions.wasmModule`; this processor instantiates it
 * synchronously with an empty import object.
 *
 * Real-time rules for process():
 * - No allocations in the steady state (all heap views are cached once).
 * - Never throw: on any failure, output silence and report through the port.
 *
 * Main thread -> worklet messages:
 *   { type: 'config', packed: Float32Array }        (73 floats, see wasmConfigPack.ts)
 *   { type: 'nextVariation' }
 *   { type: 'chime', kind }                          (SoneChimeKind)
 *   { type: 'foley', kind }                          (SoneFoleyKind)
 *   { type: 'resetSessionAge' }
 *   { type: 'clearSamples' }
 *   { type: 'scopeEnabled', enabled: boolean }
 *   { type: 'scopeRecycle', buffer: ArrayBuffer }    (returns a transferred scope buffer)
 *   { type: 'sample', id, bank, midiNote, velocityTier, tuneCents, sampleRate,
 *     channels, left: Float32Array, right?: Float32Array }
 *   { type: 'dispose' }
 *
 * Worklet -> main thread messages:
 *   { type: 'ready', abiVersion, sampleRate, stageMaxFrames }
 *   { type: 'error', message }
 *   { type: 'telemetry', scalars: Float32Array(16), strings: Uint8Array(112) }
 *   { type: 'scope', frames, left: Float32Array(512), right: Float32Array(512), meters?: Float32Array(10) }
 *   { type: 'sampleResult', id, status }
 */

const EXPECTED_ABI_VERSION = 2;
const MAX_BLOCK_FRAMES = 1024; // SONE_DSP_MAX_BLOCK_FRAMES
const SCOPE_FRAMES = 512; // SONE_DSP_SCOPE_FRAMES
const PACKED_CONFIG_CAPACITY = 80; // kPackedConfigFloats
const TELEMETRY_SCALARS = 16; // packed telemetry scalars 0..15
const TELEMETRY_STRING_BYTES = 112; // chord 0..31, key 32..55, modal 56..79, phase 80..111

const TELEMETRY_POLL_BLOCKS = 40; // ~107 ms at 48 kHz / 128-frame quanta
const TELEMETRY_HEARTBEAT_SEC = 0.25;
const SCOPE_POLL_BLOCKS = 14; // ~37 ms (~27 Hz)
const SCOPE_POOL_LIMIT = 3; // max scope buffers in flight
const MUSIC_METERS = 10; // SONE_MUSIC_METERS
const SCOPE_BUFFER_BYTES = (SCOPE_FRAMES * 2 + MUSIC_METERS) * 4;

// Packed telemetry scalars that change in steps (not every poll like RMS/peak).
const DISCRETE_TELEMETRY_INDICES = [0, 1, 2, 8, 14];

const SONE_OK = 0;
const SONE_ERR_INVALID = 1;

class SoneDspProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();

    this.ok = false;
    this.alive = true;
    this.exp = null;
    this.memBuffer = null;
    this.stageMaxFrames = 0;

    this.scopeEnabled = false;
    this.scopeBlocks = 0;
    this.scopePool = [];
    this.scopeBuffersAllocated = 0;

    this.telemetryBlocks = TELEMETRY_POLL_BLOCKS - 1; // first poll on the first block
    this.lastTelemetryPostSec = -1;
    this.lastScalars = new Float32Array(TELEMETRY_SCALARS);
    this.lastStrings = new Uint8Array(TELEMETRY_STRING_BYTES);

    this.chunkFrames = -1;
    this.outLChunk = null;
    this.outRChunk = null;

    this.port.onmessage = (event) => this.handleMessage(event.data);

    const opts = (options && options.processorOptions) || {};
    try {
      if (!(opts.wasmModule instanceof WebAssembly.Module)) {
        throw new Error('processorOptions.wasmModule is not a WebAssembly.Module');
      }
      const instance = new WebAssembly.Instance(opts.wasmModule, {});
      this.exp = instance.exports;

      const abi = this.exp.wasm_abi_version() >>> 0;
      if (abi !== EXPECTED_ABI_VERSION) {
        throw new Error(`sone-dsp ABI ${abi} does not match expected ${EXPECTED_ABI_VERSION}`);
      }

      // The global `sampleRate` is the true render rate of this context.
      const rate =
        typeof sampleRate === 'number' && sampleRate > 0
          ? sampleRate
          : Number(opts.sampleRate) || 48000;
      const status = this.exp.wasm_init(rate, opts.seedLo >>> 0, opts.seedHi >>> 0);
      if (status !== SONE_OK) {
        throw new Error(`wasm_init failed with status ${status}`);
      }

      this.stageMaxFrames = this.exp.wasm_sample_stage_max_frames() >>> 0;
      this.bindViews();
      this.ok = true;
      this.port.postMessage({
        type: 'ready',
        abiVersion: abi,
        sampleRate: rate,
        stageMaxFrames: this.stageMaxFrames,
      });
    } catch (err) {
      this.ok = false;
      this.postError(err);
    }
  }

  /** Builds every heap view once. Rebuilt only if linear memory ever grows. */
  bindViews() {
    const exp = this.exp;
    const buf = exp.memory.buffer;
    this.memBuffer = buf;

    const f32 = (ptr, len) => new Float32Array(buf, ptr >>> 0, len);

    this.cfgView = f32(exp.wasm_packed_config_ptr(), PACKED_CONFIG_CAPACITY);
    this.inL = f32(exp.wasm_in_left_ptr(), MAX_BLOCK_FRAMES);
    this.inR = f32(exp.wasm_in_right_ptr(), MAX_BLOCK_FRAMES);
    this.outL = f32(exp.wasm_out_left_ptr(), MAX_BLOCK_FRAMES);
    this.outR = f32(exp.wasm_out_right_ptr(), MAX_BLOCK_FRAMES);
    this.scopeL = f32(exp.wasm_scope_left_ptr(), SCOPE_FRAMES);
    this.scopeR = f32(exp.wasm_scope_right_ptr(), SCOPE_FRAMES);
    this.musicMeters = exp.wasm_music_meters_ptr
      ? f32(exp.wasm_music_meters_ptr(), MUSIC_METERS) : null;
    this.telView = f32(exp.wasm_packed_telemetry_ptr(), TELEMETRY_SCALARS);
    this.strView = new Uint8Array(buf, exp.wasm_packed_strings_ptr() >>> 0, TELEMETRY_STRING_BYTES);
    this.stageL = f32(exp.wasm_sample_stage_left_ptr(), this.stageMaxFrames);
    this.stageR = f32(exp.wasm_sample_stage_right_ptr(), this.stageMaxFrames);

    this.chunkFrames = -1;
  }

  ensureViews() {
    if (this.memBuffer !== this.exp.memory.buffer) this.bindViews();
  }

  postError(err) {
    const message = err && err.message ? err.message : String(err);
    try {
      this.port.postMessage({ type: 'error', message });
    } catch {
      // Port closed
    }
  }

  handleMessage(msg) {
    if (!msg || typeof msg.type !== 'string') return;

    if (msg.type === 'dispose') {
      this.ok = false;
      this.alive = false;
      this.port.onmessage = null;
      return;
    }

    if (msg.type === 'scopeEnabled') {
      this.scopeEnabled = Boolean(msg.enabled);
      this.scopeBlocks = 0;
      return;
    }

    if (msg.type === 'scopeRecycle') {
      const buffer = msg.buffer;
      if (
        buffer instanceof ArrayBuffer &&
        buffer.byteLength === SCOPE_BUFFER_BYTES &&
        this.scopePool.length < SCOPE_POOL_LIMIT
      ) {
        this.scopePool.push(buffer);
      }
      return;
    }

    if (!this.ok) {
      if (msg.type === 'sample') {
        this.port.postMessage({ type: 'sampleResult', id: msg.id, status: SONE_ERR_INVALID });
      }
      return;
    }

    try {
      this.ensureViews();
      const exp = this.exp;
      switch (msg.type) {
        case 'config': {
          const packed = msg.packed;
          if (!(packed instanceof Float32Array)) return;
          const n = Math.min(packed.length, PACKED_CONFIG_CAPACITY);
          this.cfgView.set(n === packed.length ? packed : packed.subarray(0, n));
          exp.wasm_commit_packed_config();
          break;
        }
        case 'nextVariation':
          exp.wasm_next_variation();
          break;
        case 'chime':
          exp.wasm_trigger_chime(msg.kind | 0);
          break;
        case 'foley':
          exp.wasm_trigger_foley(msg.kind | 0);
          break;
        case 'resetSessionAge':
          exp.wasm_reset_session_age();
          break;
        case 'clearSamples':
          exp.wasm_clear_samples();
          break;
        case 'sample':
          this.registerSample(msg);
          break;
        default:
          break;
      }
    } catch (err) {
      if (msg.type === 'sample') {
        this.port.postMessage({ type: 'sampleResult', id: msg.id, status: SONE_ERR_INVALID });
      }
      this.postError(err);
    }
  }

  registerSample(msg) {
    const left = msg.left;
    if (!(left instanceof Float32Array) || left.length === 0) {
      this.port.postMessage({ type: 'sampleResult', id: msg.id, status: SONE_ERR_INVALID });
      return;
    }
    const frames = Math.min(left.length, this.stageMaxFrames);
    this.stageL.set(frames === left.length ? left : left.subarray(0, frames));

    const right = msg.right;
    let channels = 1;
    if ((msg.channels | 0) >= 2 && right instanceof Float32Array && right.length >= frames) {
      this.stageR.set(frames === right.length ? right : right.subarray(0, frames));
      channels = 2;
    }

    const status = this.exp.wasm_register_staged_sample(
      msg.bank | 0,
      msg.midiNote | 0,
      msg.velocityTier | 0,
      Number(msg.tuneCents) || 0,
      Number(msg.sampleRate) || sampleRate,
      channels,
      frames,
    );
    this.port.postMessage({ type: 'sampleResult', id: msg.id, status });
  }

  process(inputs, outputs) {
    if (!this.alive) return false;

    const output = outputs[0];
    if (!output || output.length === 0) return true;
    const dstL = output[0];
    const dstR = output.length > 1 ? output[1] : null;
    const total = dstL.length;

    if (!this.ok) {
      dstL.fill(0);
      if (dstR) dstR.fill(0);
      return true;
    }

    try {
      this.ensureViews();
      const exp = this.exp;

      const input = inputs[0];
      const hasPressing = input && input.length > 0;
      const srcL = hasPressing ? input[0] : null;
      const srcR = hasPressing ? (input.length > 1 ? input[1] : input[0]) : null;

      let offset = 0;
      while (offset < total) {
        const n = Math.min(MAX_BLOCK_FRAMES, total - offset);

        if (hasPressing) {
          if (offset === 0 && n === srcL.length) {
            this.inL.set(srcL);
            this.inR.set(srcR);
          } else {
            this.inL.set(srcL.subarray(offset, offset + n));
            this.inR.set(srcR.subarray(offset, offset + n));
          }
        }

        exp.wasm_render(n, hasPressing ? 1 : 0);

        if (n !== this.chunkFrames) {
          this.chunkFrames = n;
          this.outLChunk = this.outL.subarray(0, n);
          this.outRChunk = this.outR.subarray(0, n);
        }
        dstL.set(this.outLChunk, offset);
        if (dstR) dstR.set(this.outRChunk, offset);

        offset += n;
      }

      if (++this.telemetryBlocks >= TELEMETRY_POLL_BLOCKS) {
        this.telemetryBlocks = 0;
        this.pollTelemetry();
      }

      if (this.scopeEnabled && ++this.scopeBlocks >= SCOPE_POLL_BLOCKS) {
        this.scopeBlocks = 0;
        this.pollScope();
      }
    } catch (err) {
      this.ok = false;
      dstL.fill(0);
      if (dstR) dstR.fill(0);
      this.postError(err);
    }

    return true;
  }

  pollTelemetry() {
    this.exp.wasm_refresh_telemetry();

    const scalars = this.telView;
    const strings = this.strView;
    let changed = this.lastTelemetryPostSec < 0;

    if (!changed) {
      for (let i = 0; i < DISCRETE_TELEMETRY_INDICES.length; i++) {
        const idx = DISCRETE_TELEMETRY_INDICES[i];
        if (scalars[idx] !== this.lastScalars[idx]) {
          changed = true;
          break;
        }
      }
    }
    if (!changed) {
      for (let i = 0; i < TELEMETRY_STRING_BYTES; i++) {
        if (strings[i] !== this.lastStrings[i]) {
          changed = true;
          break;
        }
      }
    }

    const now = currentTime;
    if (!changed && now - this.lastTelemetryPostSec < TELEMETRY_HEARTBEAT_SEC) return;

    this.lastScalars.set(scalars);
    this.lastStrings.set(strings);
    this.lastTelemetryPostSec = now;

    // slice() copies into small standalone arrays. Never post a view over
    // exports.memory.buffer: structured clone would copy all of linear memory.
    this.port.postMessage({
      type: 'telemetry',
      scalars: scalars.slice(),
      strings: strings.slice(),
    });
  }

  pollScope() {
    const frames = this.exp.wasm_refresh_scope(SCOPE_FRAMES) >>> 0;
    if (frames === 0) return;

    let buffer = this.scopePool.pop();
    if (!buffer) {
      // All buffers are in flight: the main thread is busy, so skip this frame.
      if (this.scopeBuffersAllocated >= SCOPE_POOL_LIMIT) return;
      this.scopeBuffersAllocated++;
      buffer = new ArrayBuffer(SCOPE_BUFFER_BYTES);
    }

    const left = new Float32Array(buffer, 0, SCOPE_FRAMES);
    const right = new Float32Array(buffer, SCOPE_FRAMES * 4, SCOPE_FRAMES);
    if (frames >= SCOPE_FRAMES) {
      left.set(this.scopeL);
      right.set(this.scopeR);
    } else {
      left.fill(0);
      right.fill(0);
      left.set(this.scopeL.subarray(0, frames));
      right.set(this.scopeR.subarray(0, frames));
    }
    const meters = this.musicMeters
      ? new Float32Array(buffer, SCOPE_FRAMES * 8, MUSIC_METERS) : undefined;
    if (meters) meters.set(this.musicMeters);
    this.port.postMessage({ type: 'scope', frames, left, right, meters }, [buffer]);
  }
}

registerProcessor('sone-dsp-processor', SoneDspProcessor);
