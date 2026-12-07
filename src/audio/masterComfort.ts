import { isSpeakerOutputRoute, type AudioOutputRoute } from '../types/audio';
import { BUTTERWORTH_Q_DB, clamp, smoothParam } from './utils';

/** Ear-canal resonance contour shared by the music and noise tone polish. */
export const COMFORT_EAR_DIP = { hz: 3500, q: 1.05, baseDb: -1.6 } as const;
/** Ultra-gentle 12 kHz air polish shared by the music and noise tone polish. */
export const COMFORT_AIR_SHELF = { hz: 12000, db: -0.5 } as const;
/** Multi-hour fatigue warm shelf corner (starts at 0 dB). */
const COMFORT_FATIGUE_SHELF_HZ = 2800;

interface TonePolish {
  earCanalDip: BiquadFilterNode;
  fatigueWarmShelf: BiquadFilterNode;
  airCushionShelf: BiquadFilterNode;
}

function createTonePolish(ctx: AudioContext): TonePolish {
  const earCanalDip = ctx.createBiquadFilter();
  earCanalDip.type = 'peaking';
  earCanalDip.frequency.value = COMFORT_EAR_DIP.hz;
  earCanalDip.Q.value = COMFORT_EAR_DIP.q;
  earCanalDip.gain.value = COMFORT_EAR_DIP.baseDb;

  const fatigueWarmShelf = ctx.createBiquadFilter();
  fatigueWarmShelf.type = 'highshelf';
  fatigueWarmShelf.frequency.value = COMFORT_FATIGUE_SHELF_HZ;
  fatigueWarmShelf.gain.value = 0;

  const airCushionShelf = ctx.createBiquadFilter();
  airCushionShelf.type = 'highshelf';
  airCushionShelf.frequency.value = COMFORT_AIR_SHELF.hz;
  airCushionShelf.gain.value = COMFORT_AIR_SHELF.db;

  earCanalDip.connect(fatigueWarmShelf);
  fatigueWarmShelf.connect(airCushionShelf);
  return { earCanalDip, fatigueWarmShelf, airCushionShelf };
}

/**
 * Transparent 8-hour psychoacoustic ear-comfort & anti-fatigue mastering stage.
 *
 * Two parallel paths with ZERO stereo crosstalk (preserves > 65 dB binaural L/R isolation):
 *
 * Music / binaural path (`input` -> `output`, then the engine limiter):
 * 1. Dual-pole sub-sonic & speaker excursion cleanup (Butterworth, Q = -3.0103 dB):
 *    - Headphones / external / auto: 34 Hz + 26 Hz.
 *    - Phone / laptop / speakers: 92 Hz + 82 Hz (24 dB/oct) + -1.9 dB smart-amp cushion.
 * 2. Shared tone polish (below).
 * 3. Slow-attack soft-knee bus glue (1.5:1 @ -10 dB, 65 ms attack, 450 ms release).
 *
 * Procedural noise path (`noiseInput` -> `noiseOutput`, then the safety ceiling directly):
 * - Tone polish ONLY. Noise skips the sub-cleanup HPF (each noise buffer carries its own route
 *   sub-bass corner) and skips `busGlue`, so steady noise gets ZERO compressor modulation.
 *
 * Shared tone polish (one copy per path, driven by the same parameters):
 * - Ear-canal resonance contour (3.5 kHz wide peaking dip, -1.6 dB base).
 * - Silky air cushion (12 kHz gentle high shelf, -0.5 dB).
 * - Multi-hour listening fatigue guard: from 0.5 h to 6 h of continuous playback, an extra
 *   -1.6 dB shelf + -1.1 dB presence dip so hour 6 feels even more restful than hour 1.
 */
export class MasterComfortStage {
  private readonly ctx: AudioContext;
  private readonly inputNode: GainNode;
  private readonly subCleanupHp: BiquadFilterNode;
  private readonly subCleanupHp2: BiquadFilterNode;
  private readonly musicPolish: TonePolish;
  private readonly busGlue: DynamicsCompressorNode;
  private readonly speakerHeadroomGain: GainNode;
  private readonly outputNode: GainNode;

  private readonly noiseInputNode: GainNode;
  private readonly noisePolish: TonePolish;
  private readonly noiseOutputNode: GainNode;

  private outputRoute: AudioOutputRoute = 'auto';
  private sessionAgeSec = 0;
  private disposed = false;

  constructor(ctx: AudioContext) {
    this.ctx = ctx;

    this.inputNode = ctx.createGain();
    this.inputNode.gain.value = 1;
    this.inputNode.channelCount = 2;
    this.inputNode.channelCountMode = 'explicit';

    // 1. Sub-sonic cleanup + adaptive speaker micro-driver excursion shield (true Butterworth)
    this.subCleanupHp = ctx.createBiquadFilter();
    this.subCleanupHp.type = 'highpass';
    this.subCleanupHp.frequency.value = 34;
    this.subCleanupHp.Q.value = BUTTERWORTH_Q_DB;

    this.subCleanupHp2 = ctx.createBiquadFilter();
    this.subCleanupHp2.type = 'highpass';
    this.subCleanupHp2.frequency.value = 26;
    this.subCleanupHp2.Q.value = BUTTERWORTH_Q_DB;

    // 2. Shared tone polish (music copy)
    this.musicPolish = createTonePolish(ctx);

    // 3. Ultra-smooth slow-attack bus glue (music only)
    this.busGlue = ctx.createDynamicsCompressor();
    this.busGlue.threshold.value = -10;
    this.busGlue.knee.value = 24;
    this.busGlue.ratio.value = 1.5;
    this.busGlue.attack.value = 0.065;
    this.busGlue.release.value = 0.45;

    // Compensates Web Audio DynamicsCompressorNode internal makeup + adds gentle speaker smart-amp cushion
    this.speakerHeadroomGain = ctx.createGain();
    this.speakerHeadroomGain.gain.value = 0.95;
    this.speakerHeadroomGain.channelCount = 2;
    this.speakerHeadroomGain.channelCountMode = 'explicit';

    this.outputNode = ctx.createGain();
    this.outputNode.gain.value = 1;
    this.outputNode.channelCount = 2;
    this.outputNode.channelCountMode = 'explicit';

    this.inputNode.connect(this.subCleanupHp);
    this.subCleanupHp.connect(this.subCleanupHp2);
    this.subCleanupHp2.connect(this.musicPolish.earCanalDip);
    this.musicPolish.airCushionShelf.connect(this.busGlue);
    this.busGlue.connect(this.speakerHeadroomGain);
    this.speakerHeadroomGain.connect(this.outputNode);

    // Procedural noise path: tone polish only (no HPF, no compressor)
    this.noiseInputNode = ctx.createGain();
    this.noiseInputNode.gain.value = 1;
    this.noiseInputNode.channelCount = 2;
    this.noiseInputNode.channelCountMode = 'explicit';

    this.noisePolish = createTonePolish(ctx);

    this.noiseOutputNode = ctx.createGain();
    this.noiseOutputNode.gain.value = 1;
    this.noiseOutputNode.channelCount = 2;
    this.noiseOutputNode.channelCountMode = 'explicit';

    this.noiseInputNode.connect(this.noisePolish.earCanalDip);
    this.noisePolish.airCushionShelf.connect(this.noiseOutputNode);
  }

  /** Music / binaural entry (sub-cleanup HPF + tone polish + bus glue). */
  get input(): AudioNode {
    return this.inputNode;
  }

  /** Music / binaural exit (feeds the master limiter). */
  get output(): AudioNode {
    return this.outputNode;
  }

  /** Procedural noise entry (tone polish only: no HPF, no compressor). */
  get noiseInput(): AudioNode {
    return this.noiseInputNode;
  }

  /** Procedural noise exit (feeds the safety ceiling directly, never the limiter). */
  get noiseOutput(): AudioNode {
    return this.noiseOutputNode;
  }

  /**
   * Adapts the music sub-sonic roll-off & output headroom to physical hardware:
   * - Headphones / external / auto: deep 34 Hz floor for velvety low-end warmth.
   * - Phone / laptop / speakers: 24 dB/oct 92 Hz excursion shield + smart-amp cushion.
   * The noise path carries its own route spectrum, so this only affects music.
   */
  setOutputRoute(route: AudioOutputRoute): void {
    if (this.disposed) return;
    this.outputRoute = route;
    const isSpeakers = isSpeakerOutputRoute(route);
    const now = this.ctx.currentTime;
    smoothParam(this.subCleanupHp.frequency, isSpeakers ? 92 : 34, now, 0.12);
    smoothParam(this.subCleanupHp2.frequency, isSpeakers ? 82 : 26, now, 0.12);
    smoothParam(this.speakerHeadroomGain.gain, isSpeakers ? 0.8 : 0.95, now, 0.12);
  }

  getOutputRoute(): AudioOutputRoute {
    return this.outputRoute;
  }

  /**
   * Updates continuous listening duration (seconds) to drive the imperceptible
   * multi-hour spectral warming curve (begins after 30 min, plateaus gently by 6 hours).
   */
  setSessionAgeSeconds(ageSec: number): void {
    if (this.disposed) return;
    const clampedAge = Math.max(0, Number.isFinite(ageSec) ? ageSec : 0);
    if (Math.abs(clampedAge - this.sessionAgeSec) < 15 && clampedAge > 0) {
      return;
    }
    this.sessionAgeSec = clampedAge;

    // Smooth logistic/cosine ramp from 0.5h (1800s) to 6.0h (21600s)
    const hours = clampedAge / 3600;
    const u = clamp((hours - 0.5) / 5.5, 0, 1);
    const ease = 0.5 - 0.5 * Math.cos(u * Math.PI);

    const earDipDb = COMFORT_EAR_DIP.baseDb - ease * 1.1; // -1.6 dB -> -2.7 dB
    const warmShelfDb = -ease * 1.6; // 0.0 dB -> -1.6 dB

    const now = this.ctx.currentTime;
    for (const polish of [this.musicPolish, this.noisePolish]) {
      smoothParam(polish.earCanalDip.gain, earDipDb, now, 1.5);
      smoothParam(polish.fatigueWarmShelf.gain, warmShelfDb, now, 1.5);
    }
  }

  resetSessionAge(): void {
    this.sessionAgeSec = -1;
    this.setSessionAgeSeconds(0);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.inputNode.disconnect();
    this.subCleanupHp.disconnect();
    this.subCleanupHp2.disconnect();
    this.busGlue.disconnect();
    this.speakerHeadroomGain.disconnect();
    this.outputNode.disconnect();
    this.noiseInputNode.disconnect();
    this.noiseOutputNode.disconnect();
    for (const polish of [this.musicPolish, this.noisePolish]) {
      polish.earCanalDip.disconnect();
      polish.fatigueWarmShelf.disconnect();
      polish.airCushionShelf.disconnect();
    }
  }
}
