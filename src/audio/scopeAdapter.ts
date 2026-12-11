/**
 * Structural scope reader interface satisfied by both Web Audio AnalyserNode
 * and our cross-platform DSP core scope ring (Web WASM Worklet + Native iOS/macOS FFI).
 */
export interface ScopeReader {
  readonly fftSize: number;
  /** Music band RMS (4), pitched attacks (5), percussion (1). */
  readonly musicMeters?: Float32Array;
  getFloatTimeDomainData(array: Float32Array<ArrayBuffer>): void;
}

/**
 * Lock-free-friendly triple-reader ring fed by stereo Float32 or Int16 PCM scope frames
 * from either the WASM AudioWorklet or the Swift AVAudioEngine native bridge.
 * Preserves the final live frame on pause so Sone's capillary ink-soak physics captures
 * the exact frozen acoustic silhouette.
 */
export class DspScopeBank {
  readonly frameCount: number;
  private readonly leftBuf: Float32Array;
  private readonly rightBuf: Float32Array;
  private readonly masterBuf: Float32Array;
  private readonly meters = new Float32Array(10);
  private hasMeters = false;

  readonly leftAnalyser: ScopeReader;
  readonly rightAnalyser: ScopeReader;
  readonly masterAnalyser: ScopeReader;

  constructor(frameCount = 512) {
    this.frameCount = frameCount;
    this.leftBuf = new Float32Array(frameCount);
    this.rightBuf = new Float32Array(frameCount);
    this.masterBuf = new Float32Array(frameCount);

    this.leftAnalyser = {
      fftSize: frameCount,
      getFloatTimeDomainData: (out) => {
        const n = Math.min(out.length, this.leftBuf.length);
        out.set(this.leftBuf.subarray(0, n));
      },
    };

    this.rightAnalyser = {
      fftSize: frameCount,
      getFloatTimeDomainData: (out) => {
        const n = Math.min(out.length, this.rightBuf.length);
        out.set(this.rightBuf.subarray(0, n));
      },
    };

    const bank = this;
    this.masterAnalyser = {
      get musicMeters() { return bank.hasMeters ? bank.meters : undefined; },
      fftSize: frameCount,
      getFloatTimeDomainData: (out) => {
        const n = Math.min(out.length, this.masterBuf.length);
        out.set(this.masterBuf.subarray(0, n));
      },
    };
  }

  pushFloatStereo(left: Float32Array, right: Float32Array, meters?: Float32Array): void {
    this.hasMeters = meters?.length === this.meters.length;
    if (this.hasMeters && meters) this.meters.set(meters);
    const n = Math.min(this.frameCount, left.length, right.length);
    for (let i = 0; i < n; i++) {
      const l = left[i];
      const r = right[i];
      this.leftBuf[i] = l;
      this.rightBuf[i] = r;
      this.masterBuf[i] = 0.5 * (l + r);
    }
  }

  /**
   * Decodes compact base64-encoded interleaved Int16 stereo PCM scope frames sent from
   * Swift `SoneAudioHost` over WKWebView bridge.
   */
  pushBase64Int16Stereo(base64: string): void {
    if (!base64 || typeof atob !== 'function') return;
    try {
      const bin = atob(base64);
      const byteLen = bin.length;
      const samplePairs = Math.min(this.frameCount, byteLen >> 2);
      if (samplePairs <= 0) return;
      const bytes = new Uint8Array(byteLen);
      for (let i = 0; i < byteLen; i++) {
        bytes[i] = bin.charCodeAt(i);
      }
      const view = new DataView(bytes.buffer);
      const inv = 1 / 32768;
      const offset = this.frameCount * 4;
      this.hasMeters = byteLen === offset + this.meters.length * 2;
      if (this.hasMeters) {
        for (let i = 0; i < this.meters.length; i++) {
          this.meters[i] = view.getInt16(offset + i * 2, true) * inv;
        }
      }
      for (let i = 0; i < samplePairs; i++) {
        const l = view.getInt16(i * 4, true) * inv;
        const r = view.getInt16(i * 4 + 2, true) * inv;
        this.leftBuf[i] = l;
        this.rightBuf[i] = r;
        this.masterBuf[i] = 0.5 * (l + r);
      }
    } catch {
      // Ignore malformed scope packets
    }
  }
}
