import type { NoiseMixerConfig } from '../types/audio';
import { clamp, createSeamlessStereoBuffer, smoothParam } from './utils';

interface NoiseChannel {
  source: AudioBufferSourceNode | null;
  gain: GainNode;
  buffer: AudioBuffer;
  trim: number;
}

/**
 * 0 KB procedural stereo noise & ambient texture generator.
 * Generates seamless crossfaded stereo AudioBuffers in memory:
 * - Brown noise (integrated white noise, warm low-passed — ADHD staple)
 * - Pink noise (Paul Kellet 7-pole filter)
 * - Rain (650 Hz–5.8 kHz airy rainfall bed + rolling rain-gust swells + Minnaert water-droplet plinks & window patter)
 * - Vinyl crackle (ultra-quiet -12 dB hiss floor + subtle 90–220 Hz turntable platter warmth + crisp sparse 0.25–1.1 ms needle pops & crackle clusters)
 */
export class NoiseMixer {
  private readonly ctx: AudioContext;
  private readonly outputNode: GainNode;

  private readonly brownChannel: NoiseChannel;
  private readonly pinkChannel: NoiseChannel;
  private readonly rainChannel: NoiseChannel;
  private readonly vinylChannel: NoiseChannel;

  // Dedicated tone shaping & live stereo motion for Brown, Rain, and Vinyl channels
  private readonly brownFilter: BiquadFilterNode;

  private readonly rainHpFilter: BiquadFilterNode;
  private readonly rainLpFilter: BiquadFilterNode;
  private readonly rainPanner: StereoPannerNode;
  private readonly rainPanLfo: OscillatorNode;
  private readonly rainPanDepth: GainNode;
  private readonly rainSwellGain: GainNode;
  private readonly rainSwellLfo: OscillatorNode;
  private readonly rainSwellDepth: GainNode;

  private readonly vinylShelfFilter: BiquadFilterNode;

  private running = false;
  private lfosStarted = false;
  private disposed = false;

  private config: NoiseMixerConfig = {
    brown: 0,
    pink: 0,
    rain: 0,
    vinyl: 0,
  };

  constructor(ctx: AudioContext) {
    this.ctx = ctx;

    this.outputNode = ctx.createGain();
    this.outputNode.gain.value = 1;
    this.outputNode.channelCount = 2;
    this.outputNode.channelCountMode = 'explicit';

    // Brown noise warm low-pass filter
    this.brownFilter = ctx.createBiquadFilter();
    this.brownFilter.type = 'lowpass';
    this.brownFilter.frequency.value = 460;
    this.brownFilter.Q.value = 0.55;

    // Rain dedicated 650 Hz – 5.8 kHz airy rainfall shaping + rolling wind-gust swells + stereo sway
    this.rainHpFilter = ctx.createBiquadFilter();
    this.rainHpFilter.type = 'highpass';
    this.rainHpFilter.frequency.value = 650;
    this.rainHpFilter.Q.value = 0.6;

    this.rainLpFilter = ctx.createBiquadFilter();
    this.rainLpFilter.type = 'lowpass';
    this.rainLpFilter.frequency.value = 5800;
    this.rainLpFilter.Q.value = 0.55;

    this.rainPanner = ctx.createStereoPanner();
    this.rainPanner.pan.value = 0;

    this.rainPanLfo = ctx.createOscillator();
    this.rainPanLfo.type = 'sine';
    this.rainPanLfo.frequency.value = 0.16;

    this.rainPanDepth = ctx.createGain();
    this.rainPanDepth.gain.value = 0.24;

    this.rainSwellGain = ctx.createGain();
    this.rainSwellGain.gain.value = 0.88;

    this.rainSwellLfo = ctx.createOscillator();
    this.rainSwellLfo.type = 'sine';
    this.rainSwellLfo.frequency.value = 0.11;

    this.rainSwellDepth = ctx.createGain();
    this.rainSwellDepth.gain.value = 0.2;

    this.rainPanLfo.connect(this.rainPanDepth);
    this.rainPanDepth.connect(this.rainPanner.pan);
    this.rainSwellLfo.connect(this.rainSwellDepth);
    this.rainSwellDepth.connect(this.rainSwellGain.gain);

    // Vinyl subtle presence clarity for crisp sparse needle pops without harshness
    this.vinylShelfFilter = ctx.createBiquadFilter();
    this.vinylShelfFilter.type = 'lowpass';
    this.vinylShelfFilter.frequency.value = 7800;
    this.vinylShelfFilter.Q.value = 0.5;

    // Channel gains
    const brownGain = ctx.createGain();
    brownGain.gain.value = 0;
    brownGain.connect(this.brownFilter);
    this.brownFilter.connect(this.outputNode);

    const pinkGain = ctx.createGain();
    pinkGain.gain.value = 0;
    pinkGain.connect(this.outputNode);

    const rainGain = ctx.createGain();
    rainGain.gain.value = 0;
    rainGain.connect(this.rainHpFilter);
    this.rainHpFilter.connect(this.rainLpFilter);
    this.rainLpFilter.connect(this.rainSwellGain);
    this.rainSwellGain.connect(this.rainPanner);
    this.rainPanner.connect(this.outputNode);

    const vinylGain = ctx.createGain();
    vinylGain.gain.value = 0;
    vinylGain.connect(this.vinylShelfFilter);
    this.vinylShelfFilter.connect(this.outputNode);

    // Generate all 4 procedural seamless stereo AudioBuffers in memory
    this.brownChannel = {
      source: null,
      gain: brownGain,
      buffer: this.buildBrownBuffer(),
      trim: 0.42,
    };

    this.pinkChannel = {
      source: null,
      gain: pinkGain,
      buffer: this.buildPinkBuffer(),
      trim: 0.24,
    };

    this.rainChannel = {
      source: null,
      gain: rainGain,
      buffer: this.buildRainBuffer(),
      trim: 0.36,
    };

    this.vinylChannel = {
      source: null,
      gain: vinylGain,
      buffer: this.buildVinylBuffer(),
      trim: 0.44,
    };
  }

  get output(): AudioNode {
    return this.outputNode;
  }

  start(config: NoiseMixerConfig): void {
    if (this.disposed) return;
    this.config = { ...config };

    const now = this.ctx.currentTime;
    if (!this.lfosStarted) {
      this.rainPanLfo.start(now);
      this.rainSwellLfo.start(now);
      this.lfosStarted = true;
    }

    if (!this.running) {
      this.startLoop(this.brownChannel, now);
      this.startLoop(this.pinkChannel, now);
      this.startLoop(this.rainChannel, now);
      this.startLoop(this.vinylChannel, now);
      this.running = true;
    }

    this.applyGains(0.06);
  }

  stop(): void {
    if (this.disposed) return;
    const now = this.ctx.currentTime;
    smoothParam(this.brownChannel.gain.gain, 0, now, 0.045);
    smoothParam(this.pinkChannel.gain.gain, 0, now, 0.045);
    smoothParam(this.rainChannel.gain.gain, 0, now, 0.045);
    smoothParam(this.vinylChannel.gain.gain, 0, now, 0.045);
  }

  update(config: NoiseMixerConfig, isPlaying: boolean): void {
    if (this.disposed) return;
    this.config = { ...config };
    if (isPlaying) {
      this.applyGains(0.055);
    }
  }

  private applyGains(tau: number): void {
    const now = this.ctx.currentTime;
    const curve = (v: number): number => Math.pow(clamp(v, 0, 1), 1.45);

    smoothParam(
      this.brownChannel.gain.gain,
      curve(this.config.brown) * this.brownChannel.trim,
      now,
      tau
    );
    smoothParam(
      this.pinkChannel.gain.gain,
      curve(this.config.pink) * this.pinkChannel.trim,
      now,
      tau
    );
    smoothParam(
      this.rainChannel.gain.gain,
      curve(this.config.rain) * this.rainChannel.trim,
      now,
      tau
    );
    smoothParam(
      this.vinylChannel.gain.gain,
      curve(this.config.vinyl) * this.vinylChannel.trim,
      now,
      tau
    );
  }

  private startLoop(channel: NoiseChannel, now: number): void {
    if (channel.source) {
      try {
        channel.source.stop();
      } catch {
        // ignore
      }
      channel.source.disconnect();
    }
    const src = this.ctx.createBufferSource();
    src.buffer = channel.buffer;
    src.loop = true;
    src.connect(channel.gain);
    src.start(now);
    channel.source = src;
  }

  /**
   * Warm integrated white noise (Brownian / Red noise) with DC blocker.
   */
  private buildBrownBuffer(): AudioBuffer {
    return createSeamlessStereoBuffer(this.ctx, 6.0, (_ch, totalSamples) => {
      const out = new Float32Array(totalSamples);
      let lastOut = 0;
      let dcPrevIn = 0;
      let dcPrevOut = 0;
      let maxAbs = 0.001;

      for (let i = 0; i < totalSamples; i++) {
        const white = Math.random() * 2 - 1;
        lastOut = (lastOut + 0.022 * white) / 1.022;
        const hp = lastOut - dcPrevIn + 0.9985 * dcPrevOut;
        dcPrevIn = lastOut;
        dcPrevOut = hp;
        out[i] = hp;
        const abs = Math.abs(hp);
        if (abs > maxAbs) maxAbs = abs;
      }

      const norm = 0.85 / maxAbs;
      for (let i = 0; i < totalSamples; i++) {
        out[i] *= norm;
      }
      return out;
    });
  }

  /**
   * Paul Kellet's classic 7-pole Pink Noise filter (-3 dB/octave).
   */
  private buildPinkBuffer(): AudioBuffer {
    return createSeamlessStereoBuffer(this.ctx, 6.0, (_ch, totalSamples) => {
      const out = new Float32Array(totalSamples);
      let b0 = 0;
      let b1 = 0;
      let b2 = 0;
      let b3 = 0;
      let b4 = 0;
      let b5 = 0;
      let b6 = 0;

      for (let i = 0; i < totalSamples; i++) {
        const white = Math.random() * 2 - 1;
        b0 = 0.99886 * b0 + white * 0.0555179;
        b1 = 0.99332 * b1 + white * 0.0750759;
        b2 = 0.96900 * b2 + white * 0.1538520;
        b3 = 0.86650 * b3 + white * 0.3104856;
        b4 = 0.55000 * b4 + white * 0.5329522;
        b5 = -0.7616 * b5 - white * 0.0168980;
        const pink = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.11;
        b6 = white * 0.115926;
        out[i] = clamp(pink, -1, 1);
      }
      return out;
    });
  }

  /**
   * Procedural Rain (8s seamless stereo):
   * - Soft airy rainfall wash modulated gently by organic wind gusts
   * - Rich micro-resonant water droplet plinks (authentic Minnaert upward bubble chirp)
   * - Soft stochastic roof/window patter bursts across L & R
   */
  private buildRainBuffer(): AudioBuffer {
    return createSeamlessStereoBuffer(this.ctx, 8.0, (ch, totalSamples, sampleRate) => {
      const out = new Float32Array(totalSamples);
      const durationSec = totalSamples / sampleRate;

      // 1. Airy soft rain bed with gentle internal gust undulation
      let lpWarm = 0;
      let hpLow = 0;
      let lpAir = 0;
      const gustPhase = ch * 1.4;

      for (let i = 0; i < totalSamples; i++) {
        const white = Math.random() * 2 - 1;
        lpWarm += 0.22 * (white - lpWarm);
        hpLow += 0.045 * (lpWarm - hpLow);
        const body = lpWarm - hpLow;

        lpAir += 0.58 * (white - lpAir);
        const air = lpAir - lpWarm;

        const tSec = i / sampleRate;
        const gust =
          0.84 +
          0.16 * Math.sin(tSec * 0.78 + gustPhase) * Math.cos(tSec * 0.34 + ch);
        out[i] = (body * 0.42 + air * 0.24) * gust;
      }

      // 2. Soft window / leaf patter micro-splashes (~36/sec per channel)
      const patterCount = Math.floor(durationSec * 36);
      for (let p = 0; p < patterCount; p++) {
        const start = Math.floor(Math.random() * (totalSamples - 900));
        const len = Math.floor(sampleRate * (0.004 + Math.random() * 0.009));
        const amp = 0.09 + Math.random() * 0.22;
        const filterAlpha = 0.25 + Math.random() * 0.35;
        let state = 0;

        for (let j = 0; j < len && start + j < totalSamples; j++) {
          const t = j / Math.max(1, len);
          const env = Math.sin(Math.min(1, t * 5) * Math.PI * 0.5) * Math.exp(-t * 4.2);
          const noise = Math.random() * 2 - 1;
          state += filterAlpha * (noise - state);
          out[start + j] += state * env * amp;
        }
      }

      // 3. Authentic Minnaert water-droplet plinks (upward frequency chirp ~1.1–3.4 kHz, ~18/sec per channel)
      const dropCount = Math.floor(durationSec * 18);
      for (let d = 0; d < dropCount; d++) {
        const clusterSize = Math.random() < 0.26 ? 2 : 1;
        const baseStart = Math.floor(Math.random() * (totalSamples - 2600));

        for (let k = 0; k < clusterSize; k++) {
          const start = baseStart + k * Math.floor(sampleRate * (0.025 + Math.random() * 0.045));
          const freq = 1050 + Math.random() * 2350;
          const len = Math.floor(sampleRate * (0.009 + Math.random() * 0.017));
          const amp = (0.14 + Math.random() * 0.24) * (k === 0 ? 1 : 0.65);
          let phase = 0;

          for (let j = 0; j < len && start + j < totalSamples; j++) {
            const t = j / Math.max(1, len);
            const env = Math.sin(Math.min(1, t * 7) * Math.PI * 0.5) * Math.exp(-t * 5.0);
            // Water bubble compresses as it closes: authentic slight upward pitch glide
            const instFreq = freq * (1 + 0.34 * t);
            phase += (2 * Math.PI * instFreq) / sampleRate;
            out[start + j] += Math.sin(phase) * env * amp;
          }
        }
      }

      let maxAbs = 0.001;
      for (let i = 0; i < totalSamples; i++) {
        const a = Math.abs(out[i]);
        if (a > maxAbs) maxAbs = a;
      }
      const norm = 0.84 / maxAbs;
      for (let i = 0; i < totalSamples; i++) {
        out[i] *= norm;
      }
      return out;
    });
  }

  /**
   * Procedural Vinyl Crackle (8s seamless stereo):
   * - Continuous hiss floor dropped -12 dB (never sounds like static/rain!)
   * - Subtle low-mid mechanical turntable platter warmth (~90–220 Hz whisper)
   * - Crisp, sparse, realistic 0.25–1.1 ms needle pops, dust ticks & uneven crackle clusters
   */
  private buildVinylBuffer(): AudioBuffer {
    return createSeamlessStereoBuffer(this.ctx, 8.0, (ch, totalSamples, sampleRate) => {
      const out = new Float32Array(totalSamples);
      const durationSec = totalSamples / sampleRate;

      // 1. Ultra-quiet analog wax hiss (-12 dB vs prior) + subtle 90–220 Hz mechanical platter warmth
      let lpHiss = 0;
      let hpHiss = 0;
      let lpRumble = 0;
      let hpSub = 0;

      // 33.3 RPM turntable rotation (~1.80s/rev) gentle organic groove modulation
      const rpmFreq = 33.333 / 60;
      const chPhase = ch * 0.9;

      for (let i = 0; i < totalSamples; i++) {
        const white = Math.random() * 2 - 1;

        // Whisper-quiet surface floor (-12 dB quieter than v1)
        lpHiss += 0.28 * (white - lpHiss);
        hpHiss += 0.08 * (lpHiss - hpHiss);
        const quietHiss = (lpHiss - hpHiss) * 0.032;

        // Soft warm mechanical platter bed (~90–220 Hz)
        lpRumble += 0.028 * (white - lpRumble);
        hpSub += 0.011 * (lpRumble - hpSub);
        const platterWarmth = (lpRumble - hpSub) * 0.16;

        const tSec = i / sampleRate;
        const grooveSway = 0.86 + 0.14 * Math.sin(2 * Math.PI * rpmFreq * tSec + chPhase);
        out[i] = (quietHiss + platterWarmth) * grooveSway;
      }

      // 2. Sparse, crisp 0.25–1.1 ms needle dust ticks & warm vinyl pops (~5.5 events/sec)
      const eventCount = Math.floor(durationSec * 5.5);
      for (let e = 0; e < eventCount; e++) {
        const isPop = Math.random() < 0.24;
        const isCluster = !isPop && Math.random() < 0.32;
        const clusterLen = isCluster ? 2 + Math.floor(Math.random() * 3) : 1;
        let cursor = Math.floor(Math.random() * (totalSamples - 4000));

        for (let k = 0; k < clusterLen; k++) {
          if (cursor >= totalSamples - 120) break;

          // True sharp micro-impulses: 0.25–0.65 ms for crisp dust ticks, 0.7–1.1 ms for warm pops
          const durSec = isPop
            ? 0.0007 + Math.random() * 0.0004
            : 0.00025 + Math.random() * 0.0004;
          const len = Math.max(8, Math.floor(sampleRate * durSec));
          const amp = isPop
            ? 0.42 + Math.random() * 0.44
            : (0.18 + Math.random() * 0.34) * (k === 0 ? 1 : 0.72);
          const sign = Math.random() < 0.5 ? 1 : -1;
          const cycles = isPop ? 1.35 : 2.6;

          for (let j = 0; j < len && cursor + j < totalSamples; j++) {
            const t = j / len;
            // Sharp asymmetric needle transient: instant spike -> fast damped ring
            const env = Math.pow(1 - t, 2.2) * Math.exp(-t * 3.4);
            const shape = Math.sin(t * Math.PI * cycles);
            out[cursor + j] += sign * amp * env * shape;
          }

          cursor += Math.floor(sampleRate * (0.012 + Math.random() * 0.036));
        }
      }

      // Soft analog tape/preamp ceiling so pops stay warm and never harshly clip
      for (let i = 0; i < totalSamples; i++) {
        out[i] = Math.tanh(out[i] * 1.1) * 0.92;
      }
      return out;
    });
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.running = false;

    const channels = [
      this.brownChannel,
      this.pinkChannel,
      this.rainChannel,
      this.vinylChannel,
    ];
    for (const ch of channels) {
      if (ch.source) {
        try {
          ch.source.stop();
        } catch {
          // ignore
        }
        ch.source.disconnect();
        ch.source = null;
      }
      ch.gain.disconnect();
    }

    if (this.lfosStarted) {
      try {
        this.rainPanLfo.stop();
        this.rainSwellLfo.stop();
      } catch {
        // ignore
      }
    }

    this.brownFilter.disconnect();
    this.rainHpFilter.disconnect();
    this.rainLpFilter.disconnect();
    this.rainPanner.disconnect();
    this.rainPanLfo.disconnect();
    this.rainPanDepth.disconnect();
    this.rainSwellGain.disconnect();
    this.rainSwellLfo.disconnect();
    this.rainSwellDepth.disconnect();
    this.vinylShelfFilter.disconnect();
    this.outputNode.disconnect();
  }
}
