import type { AmbientChapterSetting } from '../types/audio';
import {
  GenerativeHarmonyEngine,
  type GenerativeChord,
  type KeyContextSnapshot,
} from './generativeHarmony';
import type { SampleBank, SampleLoader } from './sampleLoader';
import {
  clamp,
  createModulatedReverbBus,
  createStereoPannerPool,
  midiToHz,
  normalizeKeyIndex,
  FadeRetirement,
  resetParamAutomation,
  ScheduledVoices,
  startSine,
  stopSource,
  smoothParam,
  type ModulatedReverbBus,
  type StereoPannerPool,
} from './utils';

export type AmbientChapterId =
  | 'warm-analog-cloud'
  | 'fifths-shimmer'
  | 'deep-sub-ocean'
  | 'crystalline-pulse'
  | 'felt-piano';

type PadTimbreId = 'warmAnalog' | 'glassOrgan' | 'bowedFelt' | 'choirMist';

interface AmbientChapterSpec {
  id: AmbientChapterId;
  timbre: PadTimbreId;
  /** Filter brightness offset (-0.32..+0.24) */
  brightnessOffset: number;
  /** Peak level of each individual asynchronous voice swell */
  padPeakGain: number;
  /** Peak level of each slow sub-drone breath (kept subtle, >= 6 dB quieter than continuous drone) */
  dronePeakGain: number;
  /** Reverb wetness target */
  reverbWet: number;
  /** Filter breathing LFO rate (Hz) */
  filterLfoHz: number;
  /** Probability of using sampled vibraphone shimmer vs crystalline bell in melodic motifs */
  shimmerRatio: number;
  /** How often floating Wurlitzer / Felt Piano chord petals enter (0..1 per harmonic shift) */
  petalCloudProb: number;
  /** Base pause between melodic motif phrases (seconds) */
  phraseGapSec: number;
  /** Base spacing between notes inside a melodic motif (seconds) */
  phraseNoteStepSec: number;
  /** Open-air silence factor between voice exhale and next bloom */
  voiceAirScale: number;
  /** Whether to voice open airy fifths/9ths over chord root */
  openFifthsVoicing: boolean;
  /** Whether to play gentle rhythmic stereo arpeggiated droplet motifs */
  crystallineArp: boolean;
}

const AMBIENT_CHAPTERS: readonly AmbientChapterSpec[] = [
  {
    id: 'warm-analog-cloud',
    timbre: 'warmAnalog',
    brightnessOffset: -0.05,
    padPeakGain: 0.52,
    dronePeakGain: 0.08,
    reverbWet: 0.64,
    filterLfoHz: 0.065,
    shimmerRatio: 0.56,
    petalCloudProb: 0.82,
    phraseGapSec: 5.2,
    phraseNoteStepSec: 0.88,
    voiceAirScale: 1.0,
    openFifthsVoicing: false,
    crystallineArp: false,
  },
  {
    id: 'fifths-shimmer',
    timbre: 'glassOrgan',
    brightnessOffset: 0.14,
    padPeakGain: 0.42,
    dronePeakGain: 0.06,
    reverbWet: 0.72,
    filterLfoHz: 0.083,
    shimmerRatio: 0.82,
    petalCloudProb: 0.7,
    phraseGapSec: 3.6,
    phraseNoteStepSec: 0.64,
    voiceAirScale: 1.15,
    openFifthsVoicing: true,
    crystallineArp: false,
  },
  {
    id: 'deep-sub-ocean',
    timbre: 'bowedFelt',
    brightnessOffset: -0.24,
    padPeakGain: 0.56,
    dronePeakGain: 0.11,
    reverbWet: 0.7,
    filterLfoHz: 0.041,
    shimmerRatio: 0.34,
    petalCloudProb: 0.88,
    phraseGapSec: 6.4,
    phraseNoteStepSec: 1.16,
    voiceAirScale: 1.08,
    openFifthsVoicing: false,
    crystallineArp: false,
  },
  {
    id: 'crystalline-pulse',
    timbre: 'glassOrgan',
    brightnessOffset: 0.08,
    padPeakGain: 0.32,
    dronePeakGain: 0.065,
    reverbWet: 0.74,
    filterLfoHz: 0.073,
    shimmerRatio: 0.68,
    petalCloudProb: 0.65,
    phraseGapSec: 2.3,
    phraseNoteStepSec: 0.66,
    voiceAirScale: 1.22,
    openFifthsVoicing: false,
    crystallineArp: true,
  },
  {
    id: 'felt-piano',
    timbre: 'choirMist',
    brightnessOffset: -0.14,
    padPeakGain: 0.26,
    dronePeakGain: 0.055,
    reverbWet: 0.72,
    filterLfoHz: 0.049,
    shimmerRatio: 0.22,
    petalCloudProb: 0.94,
    phraseGapSec: 3.2,
    phraseNoteStepSec: 0.92,
    voiceAirScale: 1.12,
    openFifthsVoicing: false,
    crystallineArp: false,
  },
];

// Mutually-prime Brian Eno asynchronous breathing cycles (seconds) for the 4 pad voices
const VOICE_PRIME_CYCLES_SEC = [13.7, 19.3, 23.9, 31.1] as const;

interface PadVoice {
  index: number;
  oscA: OscillatorNode | null;
  oscB: OscillatorNode | null;
  panner: StereoPannerNode;
  levelGain: GainNode;
  envGain: GainNode;
  baseCycleSec: number;
  nextBloomTime: number;
  currentMidi: number;
}

interface AmbientMotifNote {
  /** Scale step relative to motif anchor (can be negative or positive) */
  stepOffset: number;
  /** Time offset in base step units */
  beatPos: number;
  /** Relative phrasing dynamic (0.55..1.0) */
  dyn: number;
}

interface AmbientMotif {
  anchorPc: number;
  notes: AmbientMotifNote[];
  transformsLeft: number;
  transformCount: number;
}

export interface HarmonyInfo {
  rootHz: number;
  chordName: string;
}

function buildOrganicPeriodicWaves(ctx: AudioContext): Record<PadTimbreId, PeriodicWave> {
  const make = (imag: number[]): PeriodicWave => {
    const real = new Float32Array(imag.length);
    return ctx.createPeriodicWave(real, new Float32Array(imag));
  };

  return {
    // 1. Silky warm analog pad (gentle even+odd roll-off)
    warmAnalog: make([0, 1.0, 0.34, 0.18, 0.08, 0.035, 0.015]),
    // 2. Hollow ethereal glass/pipe organ (odd-weighted airy fifth/twelfth sheen)
    glassOrgan: make([0, 1.0, 0.14, 0.28, 0.05, 0.11, 0.025, 0.035]),
    // 3. Bowed felt chamber string (warm woody upper slope, zero harsh buzz)
    bowedFelt: make([0, 1.0, 0.46, 0.24, 0.12, 0.06, 0.03, 0.014, 0.007]),
    // 4. Soft choir mist ("oo/ah" warm formant focus on 2nd-4th partials)
    choirMist: make([0, 1.0, 0.38, 0.29, 0.16, 0.04, 0.018]),
  };
}

/**
 * True Brian Eno Incommensurable Polyphonic Generative Ambient Synthesizer (Phase 3).
 *
 * - Per-Voice Mutually-Prime Asynchronous Breathing: each of the 4 pad voices runs its own
 *   independent GainNode envelope on irrational prime periods (`13.7s`, `19.3s`, `23.9s`, `31.1s`),
 *   silently voice-leading onto the live Markov chord while exhaled so overlapping swells never
 *   pulse in lockstep or form a detectable envelope loop.
 * - 4 Organic PeriodicWave Timbres (`warmAnalog`, `glassOrgan`, `bowedFelt`, `choirMist`) morphing
 *   across Sonic Chapters.
 * - Shared 12-Key Functional Markov Harmony Engine with automatic minimal-motion voice leading
 *   and seamless Hybrid-mode harmonic lock with LofiSynth.
 * - Motivic Grammar Composer: invents fresh chord-tone-anchored 3-5 note motifs (Salamander Felt
 *   Piano, Wurlitzer EP200 petals, VCSL Soft-Mallet Vibraphone), answers with 1-2 musical
 *   transformations (inversion, retrograde, octave halo, augmentation), then leaves open air.
 */
export class AmbientSynth {
  private readonly ctx: AudioContext;
  private readonly sampleLoader?: SampleLoader;
  private readonly harmony: GenerativeHarmonyEngine;
  private readonly ownsHarmony: boolean;
  private readonly outputNode: GainNode;
  private readonly padWaves: Record<PadTimbreId, PeriodicWave>;

  // Breathing pad & sub-drone paths
  private readonly masterFilter: BiquadFilterNode;
  private readonly padBus: GainNode;

  private droneOsc: OscillatorNode | null = null;
  private droneFifthOsc: OscillatorNode | null = null;
  private readonly droneFifthGain: GainNode;
  private readonly droneEnvelopeGain: GainNode;
  private readonly droneFilter: BiquadFilterNode;

  // Floating Rhodes/Piano/Guitar chord petals, bowed cello body & melodic motif buses + panner pools
  private readonly rhodesCloudBus: GainNode;
  private readonly rhodesCloudBody: BiquadFilterNode;
  private readonly rhodesCloudFilter: BiquadFilterNode;
  private readonly rhodesPannerPool: StereoPannerPool;
  private readonly celloBus: GainNode;
  private readonly celloWarmFilter: BiquadFilterNode;
  private readonly celloPannerPool: StereoPannerPool;
  private readonly shimmerBus: GainNode;
  private readonly shimmerWarmFilter: BiquadFilterNode;
  private readonly shimmerPannerPool: StereoPannerPool;

  // Shared lush modulated stereo hall reverb (HPF @ 210 Hz + micro-chorus diffusion + 4.0s tail)
  private readonly dryGain: GainNode;
  private readonly reverbBus: ModulatedReverbBus;

  // Breathing filter LFO
  private filterLfo: OscillatorNode | null = null;
  private readonly filterLfoDepth: GainNode;

  // 4 independent asynchronous pad voices (each with own envGain + 2 detuned oscillators)
  private readonly padVoices: PadVoice[] = [];
  private currentTimbre: PadTimbreId = 'warmAnalog';

  private keyIndex = 0;
  private chapterIndex = 0;
  private chapterSetting: AmbientChapterSetting = 'auto';
  private melodyEnabled = true;
  private brightness = 0.58;

  // Macro-Director long-form modulation state
  private macroOpenness = 0.5;
  private macroDensity = 0.5;
  private macroPadRichness = 0.9;

  private started = false;
  private initialized = false;
  private pausedAt = 0;
  private readonly retirement = new FadeRetirement(() => this.retireSources());
  private readonly voices = new ScheduledVoices();
  private active = false;
  private disposed = false;

  // Independent asynchronous schedulers
  private nextHarmonyShiftTime = 0;
  private nextPetalTime = 0;
  private nextCelloSwellTime = 0;
  private nextDroneBreathTime = 0;
  private nextPhraseTime = 0;
  private lastSeenRootHz = 0;

  // Motivic Grammar Composer memory
  private activeMotif: AmbientMotif | null = null;
  private arpPhraseCount = 0;

  private onHarmonyChange?: (info: HarmonyInfo) => void;

  constructor(
    ctx: AudioContext,
    onHarmonyChange?: (info: HarmonyInfo) => void,
    sampleLoader?: SampleLoader,
    sharedHarmony?: GenerativeHarmonyEngine
  ) {
    this.ctx = ctx;
    this.onHarmonyChange = onHarmonyChange;
    this.sampleLoader = sampleLoader;
    this.harmony = sharedHarmony ?? new GenerativeHarmonyEngine();
    this.ownsHarmony = !sharedHarmony;
    this.padWaves = buildOrganicPeriodicWaves(ctx);

    this.outputNode = ctx.createGain();
    this.outputNode.gain.value = 0;
    this.outputNode.channelCount = 2;
    this.outputNode.channelCountMode = 'explicit';

    // Warm global low-pass for pad voices
    this.masterFilter = ctx.createBiquadFilter();
    this.masterFilter.type = 'lowpass';
    this.masterFilter.frequency.value = 1650;
    this.masterFilter.Q.value = 0.62;

    this.filterLfoDepth = ctx.createGain();
    this.filterLfoDepth.gain.value = 170;

    this.filterLfoDepth.connect(this.masterFilter.frequency);

    this.padBus = ctx.createGain();
    this.padBus.gain.value = 0.78;

    // Soft, quiet breathing sub-drone (independent slow 14–22s envelopes, never flat unbroken hum)
    this.droneFifthGain = ctx.createGain();
    this.droneFifthGain.gain.value = 0.14;

    this.droneEnvelopeGain = ctx.createGain();
    this.droneEnvelopeGain.gain.value = 0.0005;

    this.droneFilter = ctx.createBiquadFilter();
    this.droneFilter.type = 'lowpass';
    this.droneFilter.frequency.value = 250;
    this.droneFilter.Q.value = 0.5;

    // Floating Wurlitzer / Felt Piano / Acoustic Guitar chord petals routed warmly into hall reverb
    this.rhodesCloudBus = ctx.createGain();
    this.rhodesCloudBus.gain.value = 0.82;
    this.rhodesPannerPool = createStereoPannerPool(ctx, this.rhodesCloudBus, 0.56, 9);

    // Acoustic wood-body shelf (+3.0 dB @ 225 Hz) so felt piano petals & guitar carry warm wooden chest
    this.rhodesCloudBody = ctx.createBiquadFilter();
    this.rhodesCloudBody.type = 'lowshelf';
    this.rhodesCloudBody.frequency.value = 225;
    this.rhodesCloudBody.gain.value = 3.0;

    this.rhodesCloudFilter = ctx.createBiquadFilter();
    this.rhodesCloudFilter.type = 'lowpass';
    this.rhodesCloudFilter.frequency.value = 2450;
    this.rhodesCloudFilter.Q.value = 0.55;

    // Intimate Bowed Solo Cello chamber sustain bus (recessed, warm, zero rosin scratch)
    this.celloBus = ctx.createGain();
    this.celloBus.gain.value = 0.68;
    this.celloPannerPool = createStereoPannerPool(ctx, this.celloBus, 0.34, 5);

    this.celloWarmFilter = ctx.createBiquadFilter();
    this.celloWarmFilter.type = 'lowpass';
    this.celloWarmFilter.frequency.value = 1480;
    this.celloWarmFilter.Q.value = 0.55;

    // Soft-mallet vibraphone + crystalline bell melodic motif bus
    this.shimmerBus = ctx.createGain();
    this.shimmerBus.gain.value = 0.72;
    this.shimmerPannerPool = createStereoPannerPool(ctx, this.shimmerBus, 0.64, 9);

    this.shimmerWarmFilter = ctx.createBiquadFilter();
    this.shimmerWarmFilter.type = 'lowpass';
    this.shimmerWarmFilter.frequency.value = 2650;
    this.shimmerWarmFilter.Q.value = 0.55;

    // Lush 4.0-second modulated stereo hall reverb (165 Hz HPF preserves warm piano/cello body; 4.6 kHz keeps airy shimmer)
    this.reverbBus = createModulatedReverbBus(ctx, {
      durationSec: 4.0,
      decay: 2.35,
      lowpassHz: 4600,
      highpassHz: 165,
      initialWet: 0.68,
      modDepthSec: 0.0011,
    });

    this.dryGain = ctx.createGain();
    this.dryGain.gain.value = 0.42;

    const pans = [-0.56, -0.2, 0.22, 0.58];
    for (let i = 0; i < 4; i++) {
      const levelGain = ctx.createGain();
      levelGain.gain.value = 0.145;

      // Dedicated per-voice asynchronous breathing VCA
      const envGain = ctx.createGain();
      envGain.gain.value = 0.0005;

      const panner = ctx.createStereoPanner();
      panner.pan.value = pans[i];

      levelGain.connect(envGain);
      envGain.connect(panner);
      panner.connect(this.padBus);

      this.padVoices.push({
        index: i,
        oscA: null,
        oscB: null,
        panner,
        levelGain,
        envGain,
        baseCycleSec: VOICE_PRIME_CYCLES_SEC[i],
        nextBloomTime: 0,
        currentMidi: 48 + i * 7,
      });
    }

    // Wire asynchronous pad bus -> masterFilter -> dry/wet modulated reverb
    this.padBus.connect(this.masterFilter);
    this.masterFilter.connect(this.dryGain);
    this.masterFilter.connect(this.reverbBus.input);

    // Wire quiet breathing Sub-Drone -> warm LP -> dry
    this.droneFifthGain.connect(this.droneEnvelopeGain);
    this.droneEnvelopeGain.connect(this.droneFilter);
    this.droneFilter.connect(this.dryGain);

    // Wire Wurlitzer / Felt Piano / Guitar Petals -> wood-body shelf -> warm filter -> reverb + dry
    this.rhodesCloudBus.connect(this.rhodesCloudBody);
    this.rhodesCloudBody.connect(this.rhodesCloudFilter);
    this.rhodesCloudFilter.connect(this.dryGain);
    this.rhodesCloudFilter.connect(this.reverbBus.input);

    // Wire Intimate Bowed Solo Cello -> warm filter -> dry + hall reverb
    this.celloBus.connect(this.celloWarmFilter);
    this.celloWarmFilter.connect(this.dryGain);
    this.celloWarmFilter.connect(this.reverbBus.input);

    // Wire Melodic Motifs -> warm filter -> dry + generous modulated stereo reverb
    this.shimmerBus.connect(this.shimmerWarmFilter);
    this.shimmerWarmFilter.connect(this.dryGain);
    this.shimmerWarmFilter.connect(this.reverbBus.input);

    this.dryGain.connect(this.outputNode);
    this.reverbBus.wetGain.connect(this.outputNode);
  }

  get output(): AudioNode {
    return this.outputNode;
  }

  getHarmony(): HarmonyInfo {
    const keyCtx = this.harmony.getKeyContext();
    const chord = this.harmony.getCurrentChord();
    return {
      rootHz: keyCtx.rootHz,
      chordName: chord.name,
    };
  }

  private getCurrentChapter(): AmbientChapterSpec {
    if (this.chapterSetting !== 'auto') {
      const locked = AMBIENT_CHAPTERS.find((c) => c.id === this.chapterSetting);
      if (locked) return locked;
    }
    return AMBIENT_CHAPTERS[this.chapterIndex % AMBIENT_CHAPTERS.length];
  }

  private getNotesForChapter(chord: GenerativeChord): readonly [number, number, number, number] {
    const chapter = this.getCurrentChapter();
    if (chapter.openFifthsVoicing) {
      const r = clamp(chord.rootMidi, 44, 54);
      return [r, r + 7, r + 14, r + 19];
    }
    return chord.ambientVoicing;
  }

  private applyChapterTimbre(chapter: AmbientChapterSpec): void {
    if (chapter.timbre === this.currentTimbre) return;
    this.currentTimbre = chapter.timbre;
    const wave = this.padWaves[chapter.timbre];
    for (const voice of this.padVoices) {
      voice.oscA?.setPeriodicWave(wave);
    }
  }

  start(
    keyIndex: number,
    brightness: number,
    mixGain: number,
    ambientChapter: AmbientChapterSetting = 'auto',
    melodyEnabled = true
  ): void {
    if (this.disposed) return;

    if (mixGain <= 0.01) {
      this.stop();
      return;
    }
    const now = this.ctx.currentTime;
    if (!this.initialized) {
      this.initialized = true;
      this.keyIndex = normalizeKeyIndex(keyIndex);
      this.chapterSetting = ambientChapter;
      if (ambientChapter === 'auto') {
        const openingChapters = [0, 1, 2, 4];
        this.chapterIndex = openingChapters[Math.floor(Math.random() * openingChapters.length)];
      }
      if (this.ownsHarmony) {
        this.harmony.initSession({ mode: 'relax', fallbackKeyIndex: this.keyIndex, lockToFallbackKey: false });
      }
      this.nextHarmonyShiftTime = now + 15.5 + Math.random() * 6.5;
      this.nextPetalTime = now + 1.4 + Math.random() * 1.6;
      this.nextCelloSwellTime = now + 2.8 + Math.random() * 2.8;
      this.nextDroneBreathTime = now + 2.2 + Math.random() * 1.8;
      this.nextPhraseTime = now + 2.0 + Math.random() * 1.4;
      this.pausedAt = now;
    }

    if (!this.active) {
      const elapsed = now - this.pausedAt;
      this.nextHarmonyShiftTime += elapsed;
      this.nextPetalTime += elapsed;
      this.nextCelloSwellTime += elapsed;
      this.nextDroneBreathTime += elapsed;
      this.nextPhraseTime += elapsed;
      for (const voice of this.padVoices) voice.nextBloomTime += elapsed;
      this.retirement.cancel();
      this.active = true;
      this.update(keyIndex, brightness, mixGain, ambientChapter, melodyEnabled);
      if (!this.started) this.startSources(now);
      this.applyTone(now, 0.06);
      this.notifyHarmony();
    } else {
      this.update(keyIndex, brightness, mixGain, ambientChapter, melodyEnabled);
    }
  }

  private startSources(now: number): void {
    this.currentTimbre = this.getCurrentChapter().timbre;
    const detunes = [5.4, -4.7, 6.1, -5.3];
    const delays = [0.06, 2.85 + Math.random() * 1.1, 0.55 + Math.random() * 0.45, 5.6 + Math.random() * 1.8];
    for (const voice of this.padVoices) {
      const oscA = this.ctx.createOscillator();
      oscA.setPeriodicWave(this.padWaves[this.currentTimbre]);
      oscA.detune.value = detunes[voice.index];
      oscA.connect(voice.levelGain);
      const oscB = this.ctx.createOscillator();
      oscB.type = 'triangle';
      oscB.detune.value = -detunes[voice.index] * 0.85;
      oscB.connect(voice.levelGain);
      voice.oscA = oscA;
      voice.oscB = oscB;
      resetParamAutomation(voice.envGain.gain, now, 0.0005);
      voice.nextBloomTime = now + delays[voice.index];
    }

    const droneHz = midiToHz(this.harmony.getKeyContext().rootMidi - 12);
    this.droneOsc = startSine(this.ctx, droneHz, this.droneEnvelopeGain, now);
    this.droneFifthOsc = startSine(this.ctx, droneHz * 1.5, this.droneFifthGain, now);
    this.filterLfo = startSine(this.ctx, this.getCurrentChapter().filterLfoHz, this.filterLfoDepth, now);
    resetParamAutomation(this.droneEnvelopeGain.gain, now, 0.0005);
    this.nextDroneBreathTime = Math.min(this.nextDroneBreathTime, now + 2.2);
    this.applyChordImmediate(this.harmony.getCurrentChord(), now);
    for (const voice of this.padVoices) {
      voice.oscA!.start(now);
      voice.oscB!.start(now);
    }
    this.reverbBus.start(now);
    this.started = true;
  }

  stop(immediate = false): void {
    if (this.disposed) return;
    const now = this.ctx.currentTime;
    if (this.active) this.pausedAt = now;
    this.active = false;
    if (!this.started) return;
    smoothParam(this.outputNode.gain, 0, now, 0.055);
    if (immediate) this.retirement.finish();
    else this.retirement.schedule(330);
  }

  private retireSources(): void {
    for (const voice of this.padVoices) {
      if (voice.oscA) stopSource(voice.oscA);
      if (voice.oscB) stopSource(voice.oscB);
      voice.oscA = voice.oscB = null;
    }
    for (const source of [this.droneOsc, this.droneFifthOsc, this.filterLfo]) {
      if (source) stopSource(source);
    }
    this.droneOsc = this.droneFifthOsc = this.filterLfo = null;
    this.reverbBus.stop();
    this.voices.stop();
    this.started = false;
  }

  getSampleBanks(harmonyFollower: boolean, upcomingChapter?: number): SampleBank[] {
    if (!this.active) return [];
    if (!this.melodyEnabled) return ['cello'];
    if (harmonyFollower) return ['cello', 'shimmer'];

    const banks = new Set<SampleBank>(['cello', 'shimmer']);
    const addChapter = (chapter: AmbientChapterSpec) => {
      if (chapter.id !== 'felt-piano') banks.add('rhodes');
      if (!chapter.crystallineArp) banks.add('piano');
      if (chapter.id === 'warm-analog-cloud' || chapter.id === 'felt-piano') banks.add('guitar');
    };
    addChapter(this.getCurrentChapter());
    if (this.chapterSetting === 'auto' && upcomingChapter !== undefined) {
      addChapter(AMBIENT_CHAPTERS[upcomingChapter]);
    }
    return [...banks];
  }

  update(
    keyIndex: number,
    brightness: number,
    mixGain: number,
    ambientChapter?: AmbientChapterSetting,
    melodyEnabled?: boolean
  ): void {
    if (this.disposed) return;
    const now = this.ctx.currentTime;
    const nextKey = normalizeKeyIndex(keyIndex);
    this.brightness = clamp(brightness, 0, 1);

    const chapterChanged =
      ambientChapter !== undefined && ambientChapter !== this.chapterSetting;
    if (ambientChapter !== undefined) {
      this.chapterSetting = ambientChapter;
    }
    if (melodyEnabled !== undefined) {
      this.melodyEnabled = melodyEnabled;
    }

    if (nextKey !== this.keyIndex) {
      this.keyIndex = nextKey;
      if (this.ownsHarmony) {
        this.harmony.lockToLegacyKeyIndex(nextKey);
      }
      this.activeMotif = null;
      if (this.started) {
        this.applyDroneSmooth(now, 0.5);
        this.nudgeVoicesTowardCurrentChord(now);
        this.nextPhraseTime = Math.min(this.nextPhraseTime, now + 1.4);
      }
      this.notifyHarmony();
    } else if (chapterChanged && this.started) {
      const chapter = this.getCurrentChapter();
      this.applyChapterTimbre(chapter);
      this.activeMotif = null;
      this.nudgeVoicesTowardCurrentChord(now);
      this.nextPhraseTime = Math.min(this.nextPhraseTime, now + 0.9);
    }

    if (this.started) this.applyTone(now, 0.06);
    if (this.active) {
      smoothParam(this.outputNode.gain, clamp(mixGain, 0, 1), now, 0.07);
    }
  }

  setMelodyEnabled(enabled: boolean): void {
    if (this.disposed) return;
    this.melodyEnabled = Boolean(enabled);
  }

  /**
   * Smoothly transitions to one of the 5 Sonic Chapters (synced to Macro-Director arcs).
   * Ignored while the user has explicitly locked a specific chapter in The Lab.
   */
  setChapter(index: number): void {
    if (this.disposed || this.chapterSetting !== 'auto') return;
    const normalized =
      ((Math.round(index) % AMBIENT_CHAPTERS.length) + AMBIENT_CHAPTERS.length) %
      AMBIENT_CHAPTERS.length;
    if (normalized === this.chapterIndex) return;
    this.chapterIndex = normalized;
    this.activeMotif = null;

    if (this.started) {
      const now = this.ctx.currentTime;
      this.applyChapterTimbre(this.getCurrentChapter());
      this.applyTone(now, 0.8);
      this.nextPhraseTime = Math.min(this.nextPhraseTime, now + 1.4);
    }
  }

  /**
   * Called slowly (~2 Hz) by the engine Macro-Director to evolve timbre over multi-minute arcs.
   */
  setMacroState(openness: number, density: number, padRichness: number): void {
    if (this.disposed) return;
    this.macroOpenness = clamp(openness, 0, 1);
    this.macroDensity = clamp(density, 0, 1);
    this.macroPadRichness = clamp(padRichness, 0.65, 1.05);

    if (this.active && this.started) {
      this.applyTone(this.ctx.currentTime, 0.8);
    }
  }

  /**
   * Jumps cleanly into a noticeably fresh Sonic Chapter (when in 'auto'), fresh harmonic world,
   * fresh motivic identity, and immediate staggered polyphonic bloom.
   */
  nextVariation(): void {
    if (this.disposed) return;
    if (this.ownsHarmony) {
      this.harmony.jumpToFreshWorld('relax');
    }
    if (this.chapterSetting === 'auto') {
      const jump = 1 + Math.floor(Math.random() * (AMBIENT_CHAPTERS.length - 1));
      this.chapterIndex = (this.chapterIndex + jump) % AMBIENT_CHAPTERS.length;
    }
    this.activeMotif = null;
    this.arpPhraseCount = 0;

    const now = this.ctx.currentTime;
    if (this.started) {
      const chapter = this.getCurrentChapter();
      this.applyChapterTimbre(chapter);
      this.applyTone(now, 0.3);
      this.applyDroneSmooth(now, 0.45);
      // Stagger immediate re-bloom into the fresh harmony
      this.padVoices[0].nextBloomTime = now + 0.1;
      this.padVoices[2].nextBloomTime = now + 0.45;
      this.padVoices[1].nextBloomTime = now + 2.2;
      this.padVoices[3].nextBloomTime = now + 4.0;
      this.nextPetalTime = now + 0.85;
      this.nextCelloSwellTime = now + 1.6;
      this.nextPhraseTime = now + 1.3;
    }
    this.notifyHarmony();
  }

  /**
   * Called periodically by SchedulerClock (every ~25 ms).
   * When `harmonyFollower` is true (Hybrid mode alongside audible LofiSynth), Ambient follows
   * the shared GenerativeHarmonyEngine's key & chord without advancing the Markov clock itself.
   */
  tick(isAudible: boolean, harmonyFollower = false): void {
    if (this.disposed || !this.active || !this.started) return;
    const now = this.ctx.currentTime;
    const chapter = this.getCurrentChapter();

    // Sync drone smoothly if the shared harmony modulated to a new tonic
    const keyCtx = this.harmony.getKeyContext();
    if (Math.abs(keyCtx.rootHz - this.lastSeenRootHz) > 0.05) {
      this.applyDroneSmooth(now, 0.9);
      this.activeMotif = null;
    }

    // 1. Autonomous Slow Markov Harmony Clock (only when Ambient owns harmonic progression)
    if (!harmonyFollower && now >= this.nextHarmonyShiftTime) {
      const shiftSec = 15.3 + Math.random() * 9.4;
      this.harmony.advanceStep(shiftSec);
      this.applyDroneSmooth(now, 1.1);
      // Irrational slow harmonic cadence (15.3s .. 24.7s), never synced to pad voice breath periods
      this.nextHarmonyShiftTime = now + shiftSec;
      this.notifyHarmony();
    }

    // 2. Per-Voice Asynchronous Incommensurable Pad Swells (Brian Eno polyphonic overlapping loops)
    // In Hybrid mode (`harmonyFollower === true`), lock pads to the key's consonant open tonic-fifth-ninth
    // modal halo so slow 13-31s swells never clash with LofiSynth's bar-by-bar jazz chord changes!
    const liveChord = this.harmony.getCurrentChord();
    const targetNotes = harmonyFollower
      ? this.harmony.getHybridHaloNotes()
      : this.getNotesForChapter(liveChord);

    for (let i = 0; i < this.padVoices.length; i++) {
      const voice = this.padVoices[i];
      if (now < voice.nextBloomTime) continue;

      // Quietly retune voice while exhaled at near-silence so harmonies melt cleanly with zero glitches
      const targetMidi = targetNotes[i];
      voice.currentMidi = targetMidi;
      const hz = midiToHz(targetMidi);
      smoothParam(voice.oscA!.frequency, hz, now, 0.14);
      smoothParam(voice.oscB!.frequency, hz, now, 0.14);

      // Gentle slow stereo drift per swell
      const basePans = [-0.56, -0.2, 0.22, 0.58];
      const driftedPan = clamp(basePans[i] + (Math.random() - 0.5) * 0.22, -0.68, 0.68);
      smoothParam(voice.panner.pan, driftedPan, now, 1.8);

      // Prime-scaled organic swell shape with irregular open-air silence
      const cycle = voice.baseCycleSec * (0.86 + Math.random() * 0.28);
      const inhaleSec = cycle * (0.28 + Math.random() * 0.07);
      const floatSec = cycle * (0.18 + Math.random() * 0.08);
      const exhaleSec = cycle * (0.28 + Math.random() * 0.08);
      const airGapSec = Math.max(
        1.4,
        cycle * 0.16 * chapter.voiceAirScale * (0.75 + Math.random() * 0.55)
      );

      // Slight per-voice weight balance (anchor slightly fuller, upper shimmer delicate)
      const voiceWeight = i === 0 ? 1.0 : i === 1 ? 0.92 : i === 2 ? 0.88 : 0.78;
      const peak = clamp(
        chapter.padPeakGain * this.macroPadRichness * voiceWeight * (0.86 + Math.random() * 0.24),
        0.14,
        0.68
      );

      const env = voice.envGain.gain;
      const startVal = Math.max(0.0005, env.value);
      env.cancelScheduledValues(now);
      env.setValueAtTime(startVal, now);
      env.linearRampToValueAtTime(peak, now + inhaleSec);
      env.linearRampToValueAtTime(peak * (0.78 + Math.random() * 0.12), now + inhaleSec + floatSec);
      env.exponentialRampToValueAtTime(0.0006, now + inhaleSec + floatSec + exhaleSec);

      voice.nextBloomTime = now + inhaleSec + floatSec + exhaleSec + airGapSec;
    }

    // 3. Floating Wurlitzer / Felt Piano Chord Petals (pure Ambient only — never clash off-grid with LofiSynth's pianist!)
    if (!harmonyFollower && isAudible && this.melodyEnabled && now >= this.nextPetalTime) {
      // Avoid launching a 4-second piano petal right before an upcoming harmonic shift
      const secToShift = this.nextHarmonyShiftTime - now;
      if (secToShift > 3.5 && Math.random() < chapter.petalCloudProb) {
        this.triggerPetalCloud(liveChord, now + 0.08, chapter);
      }
      this.nextPetalTime = now + 8.8 + Math.random() * 8.4;
    }

    // 3b. Intimate Bowed Solo Cello Chamber Sustain (deep wooden acoustic body on a mutually-prime slow cycle)
    // In Hybrid mode (`harmonyFollower`), locks strictly to the key's consonant open tonic/5th halo so
    // slow 4-second bowed swells enrich the room without ever clashing with LofiSynth's chord changes.
    if (isAudible && now >= this.nextCelloSwellTime && this.sampleLoader?.hasInstrument('cello')) {
      const secToShift = harmonyFollower ? 99 : this.nextHarmonyShiftTime - now;
      if (secToShift > 4.2) {
        const useFifth = Math.random() < 0.34;
        const baseRoot = harmonyFollower ? keyCtx.rootMidi : liveChord.rootMidi;
        const targetMidi = useFifth
          ? clamp(baseRoot + 7, 43, 58)
          : clamp(baseRoot - (baseRoot >= 50 ? 12 : 0), 36, 52);
        const celloGain =
          (harmonyFollower
            ? 0.072
            : chapter.id === 'deep-sub-ocean'
              ? 0.118
              : chapter.id === 'felt-piano'
                ? 0.105
                : 0.095) * (0.88 + Math.random() * 0.2);
        const celloDur = 3.5 + Math.random() * 1.1;
        const celloPan = (Math.random() < 0.5 ? -1 : 1) * (0.14 + Math.random() * 0.16);
        this.sampleLoader.playNote(
          'cello',
          targetMidi,
          now + 0.08,
          celloGain,
          celloDur,
          this.celloPannerPool.pick(celloPan),
          (Math.random() - 0.5) * 3.2,
          0.44 + Math.random() * 0.24
        );
      }
      this.nextCelloSwellTime =
        now + (harmonyFollower ? 19.7 + Math.random() * 11.4 : 14.3 + Math.random() * 9.8);
    }

    // 4. Quiet Sub-Drone Slow Breathing Swell (14–23s envelope, never flat unbroken hum)
    if (now >= this.nextDroneBreathTime) {
      const inhaleSec = 5.2 + Math.random() * 2.8;
      const sustainSec = 2.2 + Math.random() * 2.4;
      const exhaleSec = 5.4 + Math.random() * 2.8;
      const restSec = 3.1 + Math.random() * 4.2;

      const dronePeak = chapter.dronePeakGain * (0.88 + Math.random() * 0.2);
      const dEnv = this.droneEnvelopeGain.gain;
      const curVal = Math.max(0.0005, dEnv.value);

      dEnv.cancelScheduledValues(now);
      dEnv.setValueAtTime(curVal, now);
      dEnv.linearRampToValueAtTime(dronePeak, now + inhaleSec);
      dEnv.linearRampToValueAtTime(dronePeak * 0.8, now + inhaleSec + sustainSec);
      dEnv.exponentialRampToValueAtTime(0.0006, now + inhaleSec + sustainSec + exhaleSec);

      this.nextDroneBreathTime = now + inhaleSec + sustainSec + exhaleSec + restSec;
    }

    // 5. Motivic Grammar Composer (fresh motifs + musical echoes + open reverberant air)
    // In Hybrid mode, Ambient contributes delicate high-register pentatonic vibraphone/bell shimmer only
    if (isAudible && this.melodyEnabled && now >= this.nextPhraseTime) {
      if (chapter.crystallineArp && !harmonyFollower) {
        const phraseDur = this.scheduleGenerativeArpPhrase(now + 0.05, chapter, liveChord, keyCtx);
        this.nextPhraseTime =
          now + phraseDur + chapter.phraseGapSec * (0.95 + Math.random() * 0.85);
      } else {
        const phraseDur = this.scheduleMotivicPhrase(
          now + 0.06,
          chapter,
          liveChord,
          keyCtx,
          harmonyFollower
        );
        const densityScale = 1.24 - this.macroDensity * 0.44;
        const hybridScale = harmonyFollower ? 1.55 : 1.0;
        this.nextPhraseTime =
          now +
          phraseDur +
          Math.max(2.4, chapter.phraseGapSec * densityScale * hybridScale) +
          Math.random() * 3.8;
      }
    }
  }

  private nudgeVoicesTowardCurrentChord(now: number): void {
    const targetNotes = this.getNotesForChapter(this.harmony.getCurrentChord());
    for (let i = 0; i < this.padVoices.length; i++) {
      const hz = midiToHz(targetNotes[i]);
      this.padVoices[i].currentMidi = targetNotes[i];
      smoothParam(this.padVoices[i].oscA!.frequency, hz, now, 0.65);
      smoothParam(this.padVoices[i].oscB!.frequency, hz, now, 0.65);
    }
  }

  private applyTone(now: number, tau: number): void {
    const chapter = this.getCurrentChapter();
    const effectiveBright = clamp(
      this.brightness + chapter.brightnessOffset + (this.macroOpenness - 0.5) * 0.2,
      0,
      1
    );
    const cutoff = 380 * Math.pow(4200 / 380, effectiveBright);
    smoothParam(this.masterFilter.frequency, cutoff, now, tau);
    smoothParam(this.filterLfo!.frequency, chapter.filterLfoHz, now, tau);
    smoothParam(this.filterLfoDepth.gain, cutoff * 0.16, now, tau);
    smoothParam(
      this.rhodesCloudFilter.frequency,
      1750 + effectiveBright * 3200,
      now,
      tau
    );
    smoothParam(
      this.shimmerWarmFilter.frequency,
      2350 + effectiveBright * 3900,
      now,
      tau
    );
    smoothParam(this.reverbBus.wetGain.gain, chapter.reverbWet, now, tau);
  }

  private applyChordImmediate(chord: GenerativeChord, now: number): void {
    const keyCtx = this.harmony.getKeyContext();
    const droneHz = midiToHz(keyCtx.rootMidi - 12);
    this.lastSeenRootHz = keyCtx.rootHz;
    this.droneOsc!.frequency.setValueAtTime(droneHz, now);
    this.droneFifthOsc!.frequency.setValueAtTime(droneHz * 1.5, now);

    const notes = this.getNotesForChapter(chord);
    for (let i = 0; i < this.padVoices.length; i++) {
      const hz = midiToHz(notes[i]);
      this.padVoices[i].currentMidi = notes[i];
      this.padVoices[i].oscA!.frequency.setValueAtTime(hz, now);
      this.padVoices[i].oscB!.frequency.setValueAtTime(hz, now);
    }
  }

  private applyDroneSmooth(now: number, glideSec: number): void {
    const keyCtx = this.harmony.getKeyContext();
    const droneHz = midiToHz(keyCtx.rootMidi - 12);
    this.lastSeenRootHz = keyCtx.rootHz;
    smoothParam(this.droneOsc!.frequency, droneHz, now, glideSec);
    smoothParam(this.droneFifthOsc!.frequency, droneHz * 1.5, now, glideSec);
  }

  /**
   * Soft floating Wurlitzer / Felt Piano chord petals rolled delicately into lush reverb.
   */
  private triggerPetalCloud(
    chord: GenerativeChord,
    startTime: number,
    chapter: AmbientChapterSpec
  ): void {
    const voicing = this.getNotesForChapter(chord);
    const octaveOffset =
      chapter.id === 'deep-sub-ocean' ? 0 : chapter.id === 'fifths-shimmer' ? 12 : 0;

    // Pick 3 airy voices with occasional order variation (up-roll vs down-roll vs inner-out)
    const rawPetals = [
      voicing[0] + octaveOffset,
      voicing[2] + octaveOffset,
      voicing[3] + (chapter.id === 'deep-sub-ocean' ? 0 : 12),
    ];
    const order = Math.random() < 0.25 ? [2, 1, 0] : Math.random() < 0.2 ? [1, 0, 2] : [0, 1, 2];
    const basePans = [-0.42, 0.06, 0.44];

    for (let idx = 0; idx < order.length; idx++) {
      const slot = order[idx];
      const midi = clamp(rawPetals[slot], 40, 76);
      const t = startTime + idx * (0.042 + Math.random() * 0.036);
      const dur = 3.2 + Math.random() * 1.4;
      const isFelt = chapter.id === 'felt-piano' || (chapter.id === 'warm-analog-cloud' && Math.random() < 0.32);
      const gain =
        (isFelt ? 0.092 : chapter.id === 'crystalline-pulse' ? 0.06 : 0.075) *
        (0.84 + Math.random() * 0.22);
      const preferredInst =
        isFelt ? 'piano' : 'rhodes';

      if (this.sampleLoader?.hasInstrument(preferredInst)) {
        const played = this.sampleLoader.playNote(
          preferredInst,
          midi,
          t,
          gain,
          dur,
          this.rhodesPannerPool.pick(basePans[slot]),
          (Math.random() - 0.5) * 4,
          preferredInst === 'piano' ? 0.46 + Math.random() * 0.22 : 0.38 + Math.random() * 0.24
        );
        if (played) continue;
      }

      this.triggerSoftRhodesSynthPetal(midi, t, basePans[slot], gain * 0.72, dur);
    }
  }

  private triggerSoftRhodesSynthPetal(
    midi: number,
    startTime: number,
    pan: number,
    peakGain: number,
    duration: number
  ): void {
    const freq = midiToHz(midi);
    const osc = this.ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, startTime);

    const harmonic = this.ctx.createOscillator();
    harmonic.type = 'triangle';
    harmonic.frequency.setValueAtTime(freq * 2, startTime);

    const harmGain = this.ctx.createGain();
    harmGain.gain.setValueAtTime(0.14, startTime);
    harmGain.gain.exponentialRampToValueAtTime(0.01, startTime + 0.65);

    const env = this.ctx.createGain();
    env.gain.setValueAtTime(0.0001, startTime);
    env.gain.linearRampToValueAtTime(peakGain, startTime + 0.055);
    env.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);

    const panner = this.ctx.createStereoPanner();
    panner.pan.setValueAtTime(pan, startTime);

    osc.connect(env);
    harmonic.connect(harmGain);
    harmGain.connect(env);
    env.connect(panner);
    panner.connect(this.rhodesCloudBus);

    osc.start(startTime);
    harmonic.start(startTime);
    osc.stop(startTime + duration + 0.08);
    harmonic.stop(startTime + duration + 0.08);

    this.voices.track(osc, () => {
      osc.disconnect();
      harmonic.disconnect();
      harmGain.disconnect();
      env.disconnect();
      panner.disconnect();
    }, harmonic);
  }

  /**
   * Builds a sorted melodic pitch ladder across 2 octaves combining the live chord's guide tones
   * and the active modal pentatonic scale so every invented motif is 100% consonant.
   */
  private buildMelodicLadder(
    chord: GenerativeChord,
    keyCtx: KeyContextSnapshot,
    minMidi: number,
    maxMidi: number
  ): number[] {
    const allowedPcs = new Set<number>();
    for (const s of keyCtx.pentatonic) {
      allowedPcs.add((keyCtx.tonicPc + s) % 12);
    }
    for (let i = 0; i < Math.min(3, chord.guideTonesPc.length); i++) {
      allowedPcs.add(chord.guideTonesPc[i]);
    }

    const ladder: number[] = [];
    for (let m = minMidi; m <= maxMidi; m++) {
      if (allowedPcs.has(m % 12)) {
        ladder.push(m);
      }
    }
    return ladder.length >= 5 ? ladder : [60, 62, 65, 67, 70, 72];
  }

  private buildPentatonicOnlyLadder(
    keyCtx: KeyContextSnapshot,
    minMidi: number,
    maxMidi: number
  ): number[] {
    const allowedPcs = new Set<number>();
    for (const s of keyCtx.pentatonic) {
      allowedPcs.add((keyCtx.tonicPc + s) % 12);
    }
    const ladder: number[] = [];
    for (let m = minMidi; m <= maxMidi; m++) {
      if (allowedPcs.has(m % 12)) {
        ladder.push(m);
      }
    }
    return ladder.length >= 5 ? ladder : [67, 70, 72, 74, 77, 79];
  }

  /**
   * Invents a fresh 3-5 note seed motif with organic stepwise motion, one expressive interval,
   * and gentle rubato spacing.
   */
  private inventMotif(chord: GenerativeChord): AmbientMotif {
    const noteCount = Math.random() < 0.35 ? 3 : Math.random() < 0.72 ? 4 : 5;
    const anchorPc =
      chord.guideTonesPc[Math.floor(Math.random() * Math.min(3, chord.guideTonesPc.length))] ??
      chord.rootPc;

    const notes: AmbientMotifNote[] = [];
    let stepOffset = 0;
    let beatPos = 0;
    let usedLeap = false;
    const trendDir = Math.random() < 0.52 ? 1 : -1;

    for (let i = 0; i < noteCount; i++) {
      // Bell-curve phrasing dynamics (gentle opening, expressive middle, soft sigh landing)
      const norm = noteCount > 1 ? i / (noteCount - 1) : 0.5;
      const arch = Math.sin(norm * Math.PI);
      const dyn = clamp(0.68 + arch * 0.28 + (Math.random() - 0.5) * 0.08, 0.58, 1.0);

      notes.push({ stepOffset, beatPos, dyn });

      // Choose next interval: predominantly stepwise (+/-1), occasional luminous leap (+/-2..3)
      if (!usedLeap && i === Math.floor(noteCount * 0.45) && Math.random() < 0.55) {
        stepOffset += trendDir * (Math.random() < 0.65 ? 2 : 3);
        usedLeap = true;
      } else {
        const moveDir = i === noteCount - 1 ? -trendDir : Math.random() < 0.7 ? trendDir : -trendDir;
        stepOffset += moveDir;
      }
      stepOffset = clamp(stepOffset, -4, 5);

      // Organic rubato note spacing (slight breath before final note)
      const stepSpan = i === noteCount - 2 ? 1.15 + Math.random() * 0.45 : 0.8 + Math.random() * 0.42;
      beatPos += stepSpan;
    }

    return {
      anchorPc,
      notes,
      transformsLeft: Math.random() < 0.68 ? 1 : 2,
      transformCount: 0,
    };
  }

  /**
   * Motivic Grammar Composer: plays a freshly invented seed motif, then echoes 1-2 musical
   * transformations (tonal inversion, retrograde tail, octave halo, or rhythmic augmentation)
   * before leaving open air and inventing a brand new motif.
   */
  private scheduleMotivicPhrase(
    startTime: number,
    chapter: AmbientChapterSpec,
    chord: GenerativeChord,
    keyCtx: KeyContextSnapshot,
    shimmerOnly = false
  ): number {
    let isEcho = false;
    let octaveShift = 0;
    let timeStretch = 1.0;
    let notesToPlay: AmbientMotifNote[];

    if (!this.activeMotif || this.activeMotif.transformsLeft <= 0) {
      this.activeMotif = this.inventMotif(chord);
      notesToPlay = this.activeMotif.notes;
    } else {
      isEcho = true;
      this.activeMotif.transformsLeft--;
      this.activeMotif.transformCount++;
      const src = this.activeMotif.notes;
      const mode = Math.floor(Math.random() * 4);

      if (mode === 0) {
        // Tonal inversion around anchor
        notesToPlay = src.map((n) => ({
          stepOffset: -n.stepOffset,
          beatPos: n.beatPos,
          dyn: n.dyn * 0.9,
        }));
      } else if (mode === 1) {
        // Retrograde tail echo (softly reversed last 3-4 notes)
        const slice = src.slice(-Math.min(4, src.length)).reverse();
        let pos = 0;
        notesToPlay = slice.map((n, idx) => {
          const out = { stepOffset: n.stepOffset, beatPos: pos, dyn: n.dyn * 0.86 };
          pos += idx === slice.length - 2 ? 1.25 : 0.95;
          return out;
        });
      } else if (mode === 2) {
        // Octave halo reply (delicate high vibraphone/bell answer)
        octaveShift = 12;
        notesToPlay = src.map((n) => ({
          stepOffset: n.stepOffset,
          beatPos: n.beatPos * 1.1,
          dyn: n.dyn * 0.8,
        }));
      } else {
        // Rhythmic augmentation sigh (1.35x stretched)
        timeStretch = 1.35;
        notesToPlay = src.map((n) => ({
          stepOffset: n.stepOffset,
          beatPos: n.beatPos,
          dyn: n.dyn * 0.84,
        }));
      }
    }

    const minMidi = shimmerOnly ? 67 : chapter.id === 'deep-sub-ocean' ? 54 : 60;
    const maxMidi = shimmerOnly ? 84 : chapter.id === 'fifths-shimmer' ? 84 : 78;
    const ladder = shimmerOnly
      ? this.buildPentatonicOnlyLadder(keyCtx, minMidi, maxMidi)
      : this.buildMelodicLadder(chord, keyCtx, minMidi, maxMidi);

    // Find anchor index closest to the center of the melodic ladder
    const centerIdx = Math.floor(ladder.length * 0.45);
    let anchorIdx = centerIdx;
    for (let i = 0; i < ladder.length; i++) {
      if (
        ladder[i] % 12 === this.activeMotif.anchorPc &&
        Math.abs(i - centerIdx) < Math.abs(anchorIdx - centerIdx)
      ) {
        anchorIdx = i;
      }
    }

    const startPan = (Math.random() < 0.5 ? -1 : 1) * (0.4 + Math.random() * 0.24);
    const endPan = -startPan * (0.6 + Math.random() * 0.28);
    const stepSec = chapter.phraseNoteStepSec * timeStretch * (0.9 + Math.random() * 0.22);

    const phraseUsesGuitar =
      !shimmerOnly &&
      !isEcho &&
      (chapter.id === 'warm-analog-cloud' || chapter.id === 'felt-piano') &&
      Boolean(this.sampleLoader?.hasInstrument('guitar')) &&
      Math.random() < 0.28;

    let lastOffset = 0;
    const count = notesToPlay.length;

    for (let i = 0; i < count; i++) {
      const ev = notesToPlay[i];
      const idx = clamp(anchorIdx + ev.stepOffset, 0, ladder.length - 1);
      const midi = clamp(ladder[idx] + octaveShift, 54, 86);

      const rubato = (Math.random() - 0.5) * 0.075;
      const offset = Math.max(0, ev.beatPos * stepSec + rubato);
      lastOffset = Math.max(lastOffset, offset);

      const t = startTime + offset;
      const frac = count > 1 ? i / (count - 1) : 0.5;
      const pan = startPan + (endPan - startPan) * frac;
      const dyn = ev.dyn;

      if (phraseUsesGuitar && this.sampleLoader) {
        const gMidi = midi > 70 ? midi - 12 : midi;
        const dur = 2.6 + Math.random() * 1.1;
        const played = this.sampleLoader.playNote(
          'guitar',
          clamp(gMidi, 44, 70),
          t,
          0.088 * dyn,
          dur,
          this.rhodesPannerPool.pick(pan * 0.65),
          (Math.random() - 0.5) * 3.2,
          0.42 * dyn + 0.16
        );
        if (played) continue;
      }

      const useFeltPiano =
        !shimmerOnly &&
        (chapter.id === 'felt-piano' || (!isEcho && Math.random() < 0.28)) &&
        midi <= 76 &&
        this.sampleLoader?.hasInstrument('piano');
      const useShimmer =
        !useFeltPiano &&
        this.sampleLoader?.hasInstrument('shimmer') &&
        (shimmerOnly || isEcho || Math.random() < chapter.shimmerRatio);

      if (useFeltPiano && this.sampleLoader) {
        const dur = 3.2 + Math.random() * 1.6;
        const played = this.sampleLoader.playNote(
          'piano',
          midi,
          t,
          0.098 * dyn,
          dur,
          this.rhodesPannerPool.pick(pan * 0.65),
          (Math.random() - 0.5) * 3,
          0.48 * dyn + 0.16
        );
        if (played) continue;
      }

      if (useShimmer && this.sampleLoader) {
        const dur = 2.5 + Math.random() * 1.5;
        const played = this.sampleLoader.playNote(
          'shimmer',
          midi,
          t,
          0.082 * dyn,
          dur,
          this.shimmerPannerPool.pick(pan),
          (Math.random() - 0.5) * 5,
          0.4 * dyn + 0.14
        );
        if (played) continue;
      }

      this.triggerBellVoice(midi, t, pan, 0.052 * dyn, 3.0 + Math.random() * 1.4);
    }

    return lastOffset + 1.25;
  }

  /**
   * Generates fresh variable-length (4-7 note) stereo chord-tone + pentatonic droplet arpeggios
   * for `Crystalline Pulse` — zero hardcoded 8-step loop.
   */
  private scheduleGenerativeArpPhrase(
    startTime: number,
    chapter: AmbientChapterSpec,
    chord: GenerativeChord,
    keyCtx: KeyContextSnapshot
  ): number {
    this.arpPhraseCount++;
    const ladder = this.buildMelodicLadder(chord, keyCtx, 60, 82);
    const noteCount = 4 + Math.floor(Math.random() * 4); // 4..7 notes
    const stepSec = chapter.phraseNoteStepSec * (0.86 + Math.random() * 0.24);
    const ascending = this.arpPhraseCount % 3 !== 2;

    let cursor = ascending
      ? Math.floor(Math.random() * Math.max(1, Math.floor(ladder.length * 0.35)))
      : ladder.length - 1 - Math.floor(Math.random() * Math.max(1, Math.floor(ladder.length * 0.35)));

    let tCursor = 0;
    for (let i = 0; i < noteCount; i++) {
      const midi = ladder[clamp(cursor, 0, ladder.length - 1)];
      const t = startTime + tCursor;
      const pan = ((i + this.arpPhraseCount) % 2 === 0 ? -1 : 1) * (0.28 + Math.random() * 0.36);
      const accent = i === 0 ? 0.96 : i === noteCount - 1 ? 0.68 : 0.8 + Math.random() * 0.12;

      if (
        this.sampleLoader?.hasInstrument('shimmer') &&
        Math.random() < chapter.shimmerRatio
      ) {
        const dur = 2.0 + Math.random() * 0.9;
        const played = this.sampleLoader.playNote(
          'shimmer',
          midi,
          t,
          0.07 * accent,
          dur,
          this.shimmerPannerPool.pick(pan),
          (Math.random() - 0.5) * 4,
          0.38 * accent + 0.14
        );
        if (played) {
          tCursor += stepSec * (0.9 + Math.random() * 0.24);
          cursor += ascending
            ? Math.random() < 0.72
              ? 1
              : 2
            : Math.random() < 0.72
              ? -1
              : -2;
          continue;
        }
      }

      this.triggerBellVoice(midi, t, pan, 0.046 * accent, 2.4);
      tCursor += stepSec * (0.9 + Math.random() * 0.24);
      cursor += ascending ? 1 : -1;
    }

    return tCursor;
  }

  private triggerBellVoice(
    midi: number,
    startTime: number,
    pan: number,
    peakGain: number,
    duration: number
  ): void {
    const freq = midiToHz(midi);

    const oscFund = this.ctx.createOscillator();
    oscFund.type = 'sine';
    oscFund.frequency.setValueAtTime(freq, startTime);

    const oscBell = this.ctx.createOscillator();
    oscBell.type = 'sine';
    oscBell.frequency.setValueAtTime(freq * 2.002, startTime);

    const bellGain = this.ctx.createGain();
    bellGain.gain.setValueAtTime(0.14 * (0.4 + 0.6 * this.brightness), startTime);

    const env = this.ctx.createGain();
    const attack = 0.075 + Math.random() * 0.1;

    env.gain.setValueAtTime(0.0001, startTime);
    env.gain.linearRampToValueAtTime(peakGain, startTime + attack);
    env.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);

    const panner = this.ctx.createStereoPanner();
    panner.pan.setValueAtTime(pan, startTime);

    oscFund.connect(env);
    oscBell.connect(bellGain);
    bellGain.connect(env);
    env.connect(panner);
    panner.connect(this.shimmerBus);

    oscFund.start(startTime);
    oscBell.start(startTime);
    oscFund.stop(startTime + duration + 0.08);
    oscBell.stop(startTime + duration + 0.08);

    this.voices.track(oscFund, () => {
      oscFund.disconnect();
      oscBell.disconnect();
      bellGain.disconnect();
      env.disconnect();
      panner.disconnect();
    }, oscBell);
  }

  private notifyHarmony(): void {
    if (this.onHarmonyChange) {
      this.onHarmonyChange(this.getHarmony());
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.active = false;

    this.retirement.finish();
    for (const voice of this.padVoices) {
      voice.levelGain.disconnect();
      voice.envGain.disconnect();
      voice.panner.disconnect();
    }

    this.droneFifthGain.disconnect();
    this.droneEnvelopeGain.disconnect();
    this.droneFilter.disconnect();
    this.filterLfoDepth.disconnect();
    this.padBus.disconnect();
    this.rhodesPannerPool.dispose();
    this.rhodesCloudBus.disconnect();
    this.rhodesCloudBody.disconnect();
    this.rhodesCloudFilter.disconnect();
    this.celloPannerPool.dispose();
    this.celloBus.disconnect();
    this.celloWarmFilter.disconnect();
    this.shimmerPannerPool.dispose();
    this.shimmerBus.disconnect();
    this.shimmerWarmFilter.disconnect();
    this.masterFilter.disconnect();
    this.reverbBus.dispose();
    this.dryGain.disconnect();
    this.outputNode.disconnect();
  }
}
