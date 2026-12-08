/**
 * Structural scope reader interface satisfied by both Web Audio AnalyserNode
 * and our cross-platform DSP core scope ring (Web WASM Worklet + Native iOS/macOS FFI).
 */
export interface ScopeReader {
  readonly fftSize: number;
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

    this.masterAnalyser = {
      fftSize: frameCount,
      getFloatTimeDomainData: (out) => {
        const n = Math.min(out.length, this.masterBuf.length);
        out.set(this.masterBuf.subarray(0, n));
      },
    };
  }

  pushFloatStereo(left: Float32Array, right: Float32Array): void {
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
