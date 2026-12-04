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
 * Generates seamless crossfaded 6-second stereo AudioBuffers in memory:
 * - Brown noise (integrated white noise, warm low-passed — ADHD staple)
 * - Pink noise (Paul Kellet 7-pole filter)
 * - Rain (bandpass-filtered stereo bed + stochastic droplet bursts + live slow stereo sway)
 * - Vinyl crackle (warm analog surface hiss + sparse soft procedural impulses)
 */
export class NoiseMixer {
  private readonly ctx: AudioContext;
  private readonly outputNode: GainNode;

  private readonly brownChannel: NoiseChannel;
  private readonly pinkChannel: NoiseChannel;
  private readonly rainChannel: NoiseChannel;
  private readonly vinylChannel: NoiseChannel;

  // Dedicated tone shaping & live stereo motion for Brown and Rain channels
  private readonly brownFilter: BiquadFilterNode;
  private readonly rainPanner: StereoPannerNode;
  private readonly rainPanLfo: OscillatorNode;
  private readonly rainPanDepth: GainNode;
  private readonly rainSwellGain: GainNode;
  private readonly rainSwellLfo: OscillatorNode;
  private readonly rainSwellDepth: GainNode;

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

    // Rain live stereo modulation (slow pan drift + gentle breath swell)
    this.rainPanner = ctx.createStereoPanner();
    this.rainPanner.pan.value = 0;

    this.rainPanLfo = ctx.createOscillator();
    this.rainPanLfo.type = 'sine';
    this.rainPanLfo.frequency.value = 0.13;

    this.rainPanDepth = ctx.createGain();
    this.rainPanDepth.gain.value = 0.28;

    this.rainSwellGain = ctx.createGain();
    this.rainSwellGain.gain.value = 0.92;

    this.rainSwellLfo = ctx.createOscillator();
    this.rainSwellLfo.type = 'sine';
    this.rainSwellLfo.frequency.value = 0.085;

    this.rainSwellDepth = ctx.createGain();
    this.rainSwellDepth.gain.value = 0.14;

    this.rainPanLfo.connect(this.rainPanDepth);
    this.rainPanDepth.connect(this.rainPanner.pan);
    this.rainSwellLfo.connect(this.rainSwellDepth);
    this.rainSwellDepth.connect(this.rainSwellGain.gain);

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
    rainGain.connect(this.rainSwellGain);
    this.rainSwellGain.connect(this.rainPanner);
    this.rainPanner.connect(this.outputNode);

    const vinylGain = ctx.createGain();
    vinylGain.gain.value = 0;
    vinylGain.connect(this.outputNode);

    // Generate all 4 procedural 6-second seamless stereo AudioBuffers in memory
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
      trim: 0.34,
    };

    this.vinylChannel = {
      source: null,
      gain: vinylGain,
      buffer: this.buildVinylBuffer(),
      trim: 0.32,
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
        // High-pass DC blocker (~12 Hz) to eliminate sub-sonic drift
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
   * Procedural Rain texture: warm bandpass-shaped stereo wash + stochastic soft water droplets.
   */
  private buildRainBuffer(): AudioBuffer {
    return createSeamlessStereoBuffer(this.ctx, 6.5, (_ch, totalSamples, sampleRate) => {
      const out = new Float32Array(totalSamples);

      // Two-pole bandpass/lowpass bed for realistic outdoor rain patter
      let lpWarm = 0;
      let hpRumble = 0;
      let lpAir = 0;

      const warmAlpha = 0.14;
      const rumbleAlpha = 0.035;
      const airAlpha = 0.42;

      for (let i = 0; i < totalSamples; i++) {
        const white = Math.random() * 2 - 1;
        lpWarm += warmAlpha * (white - lpWarm);
        hpRumble += rumbleAlpha * (lpWarm - hpRumble);
        const midRain = lpWarm - hpRumble;

        lpAir += airAlpha * (white - lpAir);
        const airRain = lpAir - lpWarm;

        out[i] = midRain * 0.95 + airRain * 0.32;
      }

      // Layer subtle stochastic water droplet bursts across the buffer
      const dropletCount = Math.floor((totalSamples / sampleRate) * 9);
      for (let d = 0; d < dropletCount; d++) {
        const start = Math.floor(Math.random() * (totalSamples - 1600));
        const freq = 950 + Math.random() * 2400;
        const decaySamples = Math.floor(sampleRate * (0.008 + Math.random() * 0.022));
        const amp = 0.05 + Math.random() * 0.11;

        for (let j = 0; j < decaySamples && start + j < totalSamples; j++) {
          const env = Math.exp(-j / (decaySamples * 0.28));
          const pitchBend = 1 + 0.18 * (j / decaySamples);
          const ping = Math.sin((2 * Math.PI * freq * pitchBend * j) / sampleRate);
          out[start + j] += ping * env * amp;
        }
      }

      // Gentle normalization
      let maxAbs = 0.001;
      for (let i = 0; i < totalSamples; i++) {
        const a = Math.abs(out[i]);
        if (a > maxAbs) maxAbs = a;
      }
      const norm = 0.78 / maxAbs;
      for (let i = 0; i < totalSamples; i++) {
        out[i] *= norm;
      }
      return out;
    });
  }

  /**
   * Procedural Vinyl Crackle: warm band-limited analog surface hiss + sparse soft dust pops.
   */
  private buildVinylBuffer(): AudioBuffer {
    return createSeamlessStereoBuffer(this.ctx, 7.0, (_ch, totalSamples, sampleRate) => {
      const out = new Float32Array(totalSamples);

      // Gentle warm tape/vinyl surface hiss (soft bandpass ~900–4500 Hz)
      let lp = 0;
      let hp = 0;
      for (let i = 0; i < totalSamples; i++) {
        const white = Math.random() * 2 - 1;
        lp += 0.24 * (white - lp);
        hp += 0.06 * (lp - hp);
        out[i] = (lp - hp) * 0.18;
      }

      // Sparse soft crackles & warm dust pops
      const crackleCount = Math.floor((totalSamples / sampleRate) * 7.5);
      for (let c = 0; c < crackleCount; c++) {
        const start = Math.floor(Math.random() * (totalSamples - 400));
        const isPop = Math.random() < 0.22;
        const len = Math.floor(sampleRate * (isPop ? 0.0028 : 0.0012));
        const amp = isPop
          ? 0.28 + Math.random() * 0.32
          : 0.08 + Math.random() * 0.16;
        const sign = Math.random() < 0.5 ? 1 : -1;

        for (let j = 0; j < len && start + j < totalSamples; j++) {
          const t = j / Math.max(1, len);
          // Smooth damped bipolar impulse (never harsh digital click)
          const env = Math.sin(t * Math.PI) * Math.exp(-t * 3.8);
          const wave = Math.sin(t * Math.PI * (isPop ? 2.5 : 4.2));
          out[start + j] += sign * amp * env * wave;
        }
      }

      for (let i = 0; i < totalSamples; i++) {
        out[i] = Math.tanh(out[i] * 1.15);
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
    this.rainPanner.disconnect();
    this.rainPanLfo.disconnect();
    this.rainPanDepth.disconnect();
    this.rainSwellGain.disconnect();
    this.rainSwellLfo.disconnect();
    this.rainSwellDepth.disconnect();
    this.outputNode.disconnect();
  }
}
