import type { LofiGrooveSetting, LofiTimbreSetting } from '../types/audio';
import type { HarmonyInfo } from './ambientSynth';
import { GenerativeHarmonyEngine } from './generativeHarmony';
import { SongMelodicComposer, type ComposedPhrase } from './melodicGrammar';
import type { SampleBank, SampleLoader } from './sampleLoader';
import {
  clamp,
  createModulatedReverbBus,
  createStereoPannerPool,
  createWarmSaturationCurve,
  midiToHz,
  normalizeKeyIndex,
  FadeRetirement,
  ScheduledVoices,
  startSine,
  stopSource,
  smoothParam,
  type ModulatedReverbBus,
  type StereoPannerPool,
} from './utils';

type KeyTimbreMode = 'felt-piano' | 'layered-keys' | 'piano-guitar' | 'dusty-rhodes';

type GrooveArchetype =
  | 'boom-bap'
  | 'halftime-rim'
  | 'minimal-pulse'
  | 'broken-neosoul'
  | 'beatless-drift';

type ArticulationStyle =
  | 'rolled-strum'
  | 'syncopated-comp'
  | 'arpeggiated-pulse'
  | 'sparse-sustain';

type ArrangementPhase =
  | 'intro-sparse'
  | 'warm-pocket'
  | 'full-groove'
  | 'rim-float'
  | 'beatless-breath';

interface GrooveSpec {
  id: GrooveArchetype;
  swingRatio: number;
  kick: readonly number[];
  snare: readonly number[];
  rim: readonly number[];
  hat: readonly number[];
  openHat: readonly number[];
  kickSoftnessHz: number;
  shimmerAccentProb: number;
}

const TIMBRE_ORDER: readonly KeyTimbreMode[] = [
  'felt-piano',
  'layered-keys',
  'piano-guitar',
  'dusty-rhodes',
];

const GROOVE_ORDER: readonly GrooveArchetype[] = [
  'boom-bap',
  'minimal-pulse',
  'halftime-rim',
  'broken-neosoul',
  'beatless-drift',
];

const ARTICULATION_ORDER: readonly ArticulationStyle[] = [
  'rolled-strum',
  'syncopated-comp',
  'sparse-sustain',
  'arpeggiated-pulse',
];

const ARRANGEMENT_FLOW: readonly ArrangementPhase[] = [
  'intro-sparse',
  'warm-pocket',
  'full-groove',
  'rim-float',
  'full-groove',
  'beatless-breath',
  'warm-pocket',
];

const GROOVE_SPECS: Record<GrooveArchetype, GrooveSpec> = {
  // 1. Classic warm dusty LoFi Girl boom-bap pocket
  'boom-bap': {
    id: 'boom-bap',
    swingRatio: 1.14,
    kick: [0.9, 0, 0, 0, 0, 0, 0, 0.48, 0, 0, 0.78, 0, 0, 0, 0.3, 0],
    snare: [0, 0, 0, 0, 0.76, 0, 0, 0, 0, 0, 0, 0, 0.8, 0, 0, 0.18],
    rim: [0, 0, 0, 0, 0, 0, 0, 0.22, 0, 0.16, 0, 0, 0, 0, 0, 0],
    hat: [0.46, 0, 0.26, 0, 0.4, 0, 0.3, 0.15, 0.44, 0, 0.28, 0, 0.4, 0, 0, 0.16],
    openHat: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0.22, 0],
    kickSoftnessHz: 235,
    shimmerAccentProb: 0.22,
  },
  // 2. Spacious half-time pocket: wooden cross-stick rimshot on beat 3, open air
  'halftime-rim': {
    id: 'halftime-rim',
    swingRatio: 1.12,
    kick: [0.86, 0, 0, 0, 0, 0, 0.44, 0, 0, 0, 0, 0.36, 0, 0, 0, 0],
    snare: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    rim: [0, 0, 0, 0, 0, 0, 0, 0, 0.68, 0, 0, 0, 0, 0, 0.24, 0],
    hat: [0.34, 0, 0, 0.2, 0.3, 0, 0.24, 0, 0.38, 0, 0.2, 0, 0.28, 0, 0, 0.16],
    openHat: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0.26, 0],
    kickSoftnessHz: 210,
    shimmerAccentProb: 0.6,
  },
  // 3. Brain.fm-style hypnotic Focus groove: muted low kick pulse, soft syncopated hats
  'minimal-pulse': {
    id: 'minimal-pulse',
    swingRatio: 1.05,
    kick: [0.72, 0, 0, 0, 0.54, 0, 0, 0, 0.68, 0, 0, 0.28, 0.52, 0, 0, 0],
    snare: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    rim: [0, 0, 0, 0.22, 0, 0, 0.26, 0, 0, 0, 0.24, 0, 0, 0, 0.24, 0],
    hat: [0.24, 0.14, 0.34, 0.12, 0.24, 0.14, 0.32, 0.14, 0.24, 0.14, 0.34, 0.12, 0.24, 0.15, 0.32, 0.14],
    openHat: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    kickSoftnessHz: 155,
    shimmerAccentProb: 0.34,
  },
  // 4. Syncopated off-beat Neo-Soul / Dilla pocket
  'broken-neosoul': {
    id: 'broken-neosoul',
    swingRatio: 1.16,
    kick: [0.88, 0, 0, 0.42, 0, 0, 0.5, 0, 0, 0.74, 0, 0, 0, 0.4, 0, 0],
    snare: [0, 0, 0, 0, 0.7, 0, 0, 0.2, 0, 0, 0, 0, 0.76, 0, 0, 0.22],
    rim: [0, 0, 0.24, 0, 0, 0, 0, 0, 0, 0, 0.28, 0, 0, 0, 0.22, 0],
    hat: [0.42, 0, 0.28, 0.18, 0.38, 0, 0, 0.22, 0.44, 0, 0.28, 0, 0.4, 0.16, 0.3, 0],
    openHat: [0, 0, 0, 0, 0, 0, 0.24, 0, 0, 0, 0, 0, 0, 0, 0, 0.2],
    kickSoftnessHz: 225,
    shimmerAccentProb: 0.3,
  },
  // 5. Beatless drift: drums drop out completely for floating piano/Rhodes + upright bass
  'beatless-drift': {
    id: 'beatless-drift',
    swingRatio: 1.08,
    kick: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    snare: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    rim: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    hat: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    openHat: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    kickSoftnessHz: 180,
    shimmerAccentProb: 0.68,
  },
};

function snapPitchToPitchClasses(
  targetMidi: number,
  pitchClasses: readonly number[],
  minMidi: number,
  maxMidi: number
): number {
  let best = clamp(targetMidi, minMidi, maxMidi);
  let bestDist = 999;
  const pcSet = new Set(pitchClasses.map((pc) => ((pc % 12) + 12) % 12));
  for (let m = minMidi; m <= maxMidi; m++) {
    if (!pcSet.has(m % 12)) continue;
    const d = Math.abs(m - targetMidi);
    if (d < bestDist) {
      bestDist = d;
      best = m;
    }
  }
  return best;
}

/**
 * Living Lo-Fi Studio Trio Synthesizer (Phase 6).
 *
 * - Connected to the shared 12-Key Functional Markov Harmony Engine (voice-led rootless jazz
 *   voicings, slash-chord & pedal-point Home Themes, variable harmonic rhythm with beat-3 splits,
 *   A / A' / B / A song movements, and slow pivot-chord modulations).
 * - Song-Level Leitmotif Composer (`SongMelodicComposer`): invents ONE signature Leitmotif per
 *   5-minute movement from 16 human phrasing idioms, weaving Statement -> Consequent Answer ->
 *   Reharmonized Returns -> Conversational Vibraphone Tail Echoes with natural breath rests.
 * - Conversational Trio Interplay: left-hand comping ducks gracefully when the melody sings;
 *   upright bass walks melodically across phrase-ending silences; breakdown reverb blooms softly.
 * - Living Human Pocket Drummer: multi-bar arrangement arcs, probabilistic ghost snares,
 *   turnaround fills & J Dilla pocket dropouts, and organic per-bar micro-timing sway.
 */
export class LofiSynth {
  private readonly ctx: AudioContext;
  private readonly sampleLoader?: SampleLoader;
  private readonly harmony: GenerativeHarmonyEngine;
  private readonly ownsHarmony: boolean;
  private readonly outputNode: GainNode;

  // Felt Piano bus (warm Salamander C5 Grand with wood-body soundboard shelf -> preTapeBus + room reverb)
  private readonly pianoBus: GainNode;
  private readonly pianoPannerPool: StereoPannerPool;
  private readonly pianoWoodShelf: BiquadFilterNode;
  private readonly pianoWarmBody: BiquadFilterNode;
  private readonly pianoFeltFilter: BiquadFilterNode;

  // Warm Fingerpicked Acoustic Guitar bus (intimate studio companion voice -> preTapeBus + room reverb)
  private readonly guitarBus: GainNode;
  private readonly guitarPannerPool: StereoPannerPool;
  private readonly guitarBodyShelf: BiquadFilterNode;
  private readonly guitarWarmFilter: BiquadFilterNode;

  // Wurlitzer / Rhodes bus (subtle slow stereo width + modulated studio plate reverb)
  private readonly rhodesBus: GainNode;
  private readonly rhodesPannerPool: StereoPannerPool;
  private readonly rhodesChorusDelay: DelayNode;
  private rhodesChorusLfo: OscillatorNode | null = null;
  private readonly rhodesChorusDepth: GainNode;
  private readonly rhodesChorusWet: GainNode;
  private readonly rhodesReverbBus: ModulatedReverbBus;

  private readonly bassBus: GainNode;
  private readonly bassWarmFilter: BiquadFilterNode;
  private readonly drumBus: GainNode;
  private readonly drumDustFilter: BiquadFilterNode;

  // Master tape warmth chain: keysSidechainGain -> preTapeBus -> gentle saturation -> micro-drift -> warmth LP -> output
  private readonly keysSidechainGain: GainNode;
  private readonly preTapeBus: GainNode;
  private readonly tapeSaturator: WaveShaperNode;
  private readonly tapeDelay: DelayNode;
  private wowLfo: OscillatorNode | null = null;
  private readonly wowDepth: GainNode;
  private readonly warmthFilter: BiquadFilterNode;

  // Pre-generated short noise buffer for synthesized drum fallback
  private readonly drumNoiseBuffer: AudioBuffer;

  private keyIndex = 0;
  private grooveIndex = 0;
  private articulationIndex = 0;
  private timbreIndex = 0;
  private registerLift = false;
  private bpm = 74;
  private brightness = 0.58;

  // User Lab tuning controls
  private drumsEnabled = true;
  private lofiGrooveSetting: LofiGrooveSetting | 'beatless-drift' = 'auto';
  private lofiTimbreSetting: LofiTimbreSetting = 'auto';
  private melodyEnabled = true;

  // Macro-Director modulation
  private macroOpenness = 0.5;
  private macroDensity = 0.5;

  private started = false;
  private initialized = false;
  private pausedAt = 0;
  private readonly retirement = new FadeRetirement(() => this.retireSources());
  private readonly voices = new ScheduledVoices();
  private active = false;
  private disposed = false;

  // 16th-note lookahead scheduler state
  private stepInBar = 0; // 0..15
  private nextStepTime = 0;
  private totalBarsPlayed = 0;
  private barsInSection = 0;
  private sectionTargetBars = 80;
  private sectionMutationPhase = 0; // Evolves 1 dimension at a time so songs settle deeply (4-6 min)

  // Living arrangement arc & per-bar human drummer state
  private arrangementIndex = 0;
  private barsInArrangement = 0;
  private arrangementTargetBars = 4;
  private barPocketLagSec = 0.01;
  private barTurnaroundMode: 'none' | 'ghost-pickup' | 'open-lift' | 'dilla-dropout' = 'none';
  private barAnticipatedNextChord = false;
  private prevBarAnticipated = false;
  private barKickDropBeat3 = false;
  private barHatAccentParity = 0;

  // Song-level Leitmotif & conversational phrasing state (Phase 6)
  private readonly melodist = new SongMelodicComposer();
  private activePhrase: ComposedPhrase | null = null;
  private pendingTailEcho: number[] | null = null;
  private phraseBarCursor = 0; // 0 or 1 inside active 2-bar phrase
  private phraseRestBarsRemaining = 0;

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

    this.outputNode = ctx.createGain();
    this.outputNode.gain.value = 0;
    this.outputNode.channelCount = 2;
    this.outputNode.channelCountMode = 'explicit';

    // 1. Warm Felt Piano chain (full acoustic soundboard chest + cozy muted upright felt timbre)
    this.pianoBus = ctx.createGain();
    this.pianoBus.gain.value = 0.84;
    this.pianoPannerPool = createStereoPannerPool(ctx, this.pianoBus, 0.42, 9);

    this.pianoWoodShelf = ctx.createBiquadFilter();
    this.pianoWoodShelf.type = 'lowshelf';
    this.pianoWoodShelf.frequency.value = 230;
    this.pianoWoodShelf.gain.value = 3.2;

    this.pianoWarmBody = ctx.createBiquadFilter();
    this.pianoWarmBody.type = 'peaking';
    this.pianoWarmBody.frequency.value = 310;
    this.pianoWarmBody.Q.value = 0.75;
    this.pianoWarmBody.gain.value = 2.2;

    this.pianoFeltFilter = ctx.createBiquadFilter();
    this.pianoFeltFilter.type = 'lowpass';
    this.pianoFeltFilter.frequency.value = 1850;
    this.pianoFeltFilter.Q.value = 0.55;

    // 1b. Warm Fingerpicked Acoustic Guitar companion chain
    this.guitarBus = ctx.createGain();
    this.guitarBus.gain.value = 0.72;
    this.guitarPannerPool = createStereoPannerPool(ctx, this.guitarBus, 0.42, 7);

    this.guitarBodyShelf = ctx.createBiquadFilter();
    this.guitarBodyShelf.type = 'lowshelf';
    this.guitarBodyShelf.frequency.value = 210;
    this.guitarBodyShelf.gain.value = 2.4;

    this.guitarWarmFilter = ctx.createBiquadFilter();
    this.guitarWarmFilter.type = 'lowpass';
    this.guitarWarmFilter.frequency.value = 2650;
    this.guitarWarmFilter.Q.value = 0.55;

    // 2. Smooth Wurlitzer/Rhodes chain: subtle slow stereo width + modulated studio plate reverb
    this.rhodesBus = ctx.createGain();
    this.rhodesBus.gain.value = 0.72;
    this.rhodesPannerPool = createStereoPannerPool(ctx, this.rhodesBus, 0.36, 9);

    this.rhodesChorusDelay = ctx.createDelay(0.05);
    this.rhodesChorusDelay.delayTime.value = 0.014;

    this.rhodesChorusDepth = ctx.createGain();
    this.rhodesChorusDepth.gain.value = 0.00075;

    this.rhodesChorusWet = ctx.createGain();
    this.rhodesChorusWet.gain.value = 0.2;

    this.rhodesChorusDepth.connect(this.rhodesChorusDelay.delayTime);

    this.rhodesReverbBus = createModulatedReverbBus(ctx, {
      durationSec: 2.35,
      decay: 2.55,
      lowpassHz: 3800,
      highpassHz: 170,
      initialWet: 0.36,
      modDepthSec: 0.00075,
    });

    // 3. Warm Upright Bass bus
    this.bassBus = ctx.createGain();
    this.bassBus.gain.value = 0.72;

    this.bassWarmFilter = ctx.createBiquadFilter();
    this.bassWarmFilter.type = 'lowpass';
    this.bassWarmFilter.frequency.value = 430;
    this.bassWarmFilter.Q.value = 0.65;

    // 4. Dusty Studio Drum bus
    this.drumBus = ctx.createGain();
    this.drumBus.gain.value = 0.6;

    this.drumDustFilter = ctx.createBiquadFilter();
    this.drumDustFilter.type = 'lowpass';
    this.drumDustFilter.frequency.value = 3600;
    this.drumDustFilter.Q.value = 0.55;

    // 5. Master tape chain + subtle analog kick-to-keys sidechain breath (~1.7 dB room glue)
    this.keysSidechainGain = ctx.createGain();
    this.keysSidechainGain.gain.value = 1.0;

    this.preTapeBus = ctx.createGain();
    this.preTapeBus.gain.value = 0.92;

    this.tapeSaturator = ctx.createWaveShaper();
    this.tapeSaturator.curve = createWarmSaturationCurve(1.18);
    this.tapeSaturator.oversample = '2x';

    this.tapeDelay = ctx.createDelay(0.04);
    this.tapeDelay.delayTime.value = 0.008;

    this.wowDepth = ctx.createGain();
    this.wowDepth.gain.value = 0.00016;

    this.wowDepth.connect(this.tapeDelay.delayTime);

    this.warmthFilter = ctx.createBiquadFilter();
    this.warmthFilter.type = 'lowpass';
    this.warmthFilter.frequency.value = 3200;
    this.warmthFilter.Q.value = 0.62;

    // Wire Felt Piano chain -> soundboard wood shelf -> body -> felt LP -> keysSidechainGain + studio reverb
    this.pianoBus.connect(this.pianoWoodShelf);
    this.pianoWoodShelf.connect(this.pianoWarmBody);
    this.pianoWarmBody.connect(this.pianoFeltFilter);
    this.pianoFeltFilter.connect(this.keysSidechainGain);
    this.pianoFeltFilter.connect(this.rhodesReverbBus.input);

    // Wire Acoustic Guitar chain -> wood shelf -> warm LP -> keysSidechainGain + studio reverb
    this.guitarBus.connect(this.guitarBodyShelf);
    this.guitarBodyShelf.connect(this.guitarWarmFilter);
    this.guitarWarmFilter.connect(this.keysSidechainGain);
    this.guitarWarmFilter.connect(this.rhodesReverbBus.input);

    // Wire Rhodes chain -> keysSidechainGain + chorus + modulated reverb
    this.rhodesBus.connect(this.keysSidechainGain);
    this.rhodesBus.connect(this.rhodesChorusDelay);
    this.rhodesChorusDelay.connect(this.rhodesChorusWet);
    this.rhodesChorusWet.connect(this.keysSidechainGain);
    this.rhodesBus.connect(this.rhodesReverbBus.input);

    this.rhodesReverbBus.wetGain.connect(this.keysSidechainGain);
    this.keysSidechainGain.connect(this.preTapeBus);

    // Wire Bass & Drums -> preTapeBus
    this.bassBus.connect(this.bassWarmFilter);
    this.bassWarmFilter.connect(this.preTapeBus);
    this.drumBus.connect(this.drumDustFilter);
    this.drumDustFilter.connect(this.preTapeBus);

    // Wire Tape warmth chain -> outputNode
    this.preTapeBus.connect(this.tapeSaturator);
    this.tapeSaturator.connect(this.tapeDelay);
    this.tapeDelay.connect(this.warmthFilter);
    this.warmthFilter.connect(this.outputNode);

    this.drumNoiseBuffer = this.buildDrumNoiseBuffer();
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

  private getCurrentGroove(): GrooveSpec {
    if (this.lofiGrooveSetting !== 'auto') {
      return GROOVE_SPECS[this.lofiGrooveSetting];
    }
    return GROOVE_SPECS[GROOVE_ORDER[this.grooveIndex % GROOVE_ORDER.length]];
  }

  private getCurrentArrangement(): ArrangementPhase {
    if (this.lofiGrooveSetting !== 'auto') {
      // Keep user-locked groove active while gently breathing between warm-pocket & full-groove
      return this.arrangementIndex % 2 === 0 ? 'warm-pocket' : 'full-groove';
    }
    return ARRANGEMENT_FLOW[this.arrangementIndex % ARRANGEMENT_FLOW.length];
  }

  private getCurrentArticulation(): ArticulationStyle {
    return ARTICULATION_ORDER[this.articulationIndex % ARTICULATION_ORDER.length];
  }

  private getCurrentTimbre(): KeyTimbreMode {
    if (this.lofiTimbreSetting !== 'auto') {
      return this.lofiTimbreSetting;
    }
    return TIMBRE_ORDER[this.timbreIndex % TIMBRE_ORDER.length];
  }

  private getVoicingForSection(
    voicing: readonly [number, number, number, number]
  ): readonly [number, number, number, number] {
    if (!this.registerLift) return voicing;
    return [voicing[0], voicing[1], voicing[2] + 12, voicing[3]];
  }

  private applyDrumlessPresence(now: number, tau: number): void {
    const boost = this.drumsEnabled ? 1.0 : 1.19;
    smoothParam(this.pianoBus.gain, 0.84 * boost, now, tau);
    smoothParam(this.guitarBus.gain, 0.72 * boost, now, tau);
    smoothParam(this.rhodesBus.gain, 0.72 * boost, now, tau);
    smoothParam(this.bassBus.gain, 0.72 * (this.drumsEnabled ? 1.0 : 1.14), now, tau);
  }

  /**
   * Organic Breakdown Reverb Bloom: gently blooms studio plate reverb during drumless breaths
   * (`beatless-breath` / `beatless-drift`) and tucks it back cleanly when drums re-enter.
   */
  private applyArrangementReverb(now: number, tau: number): void {
    const isOpenBreath =
      !this.drumsEnabled ||
      this.getCurrentArrangement() === 'beatless-breath' ||
      this.getCurrentGroove().id === 'beatless-drift';
    const targetWet = isOpenBreath ? 0.48 : 0.36;
    smoothParam(this.rhodesReverbBus.wetGain.gain, targetWet, now, tau);
  }

  start(
    keyIndex: number,
    bpm: number,
    brightness: number,
    mixGain: number,
    opts?: {
      drumsEnabled?: boolean;
      lofiGroove?: LofiGrooveSetting;
      lofiTimbre?: LofiTimbreSetting;
      melodyEnabled?: boolean;
    }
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
      this.bpm = clamp(bpm, 60, 96);
      this.lofiGrooveSetting = opts?.lofiGroove ?? 'auto';
      if (this.ownsHarmony) {
        this.harmony.initSession({ mode: 'adhd-beta', fallbackKeyIndex: this.keyIndex, lockToFallbackKey: false });
      }
      // Fresh session identity (never opens identically on Monday vs Tuesday!)
      // For faster kinetic modes (BPM >= 76, e.g. Pulse), open on a rich rhythmic pocket rather than sparse minimal-pulse
      const openingGrooves = this.bpm >= 76 ? [0, 3, 2] : [0, 1, 2, 3];
      this.grooveIndex = openingGrooves[Math.floor(Math.random() * openingGrooves.length)];
      // Favor warm Salamander Felt Piano, Layered Keys & Piano+Acoustic Guitar for rich studio wood body
      const tRoll = Math.random();
      this.timbreIndex = tRoll < 0.38 ? 0 : tRoll < 0.7 ? 1 : tRoll < 0.88 ? 2 : 3;
      const openingArticulations = this.bpm >= 76 ? [0, 1, 3] : [0, 1, 2, 3];
      this.articulationIndex =
        openingArticulations[Math.floor(Math.random() * openingArticulations.length)];
      this.registerLift = Math.random() < 0.35;

      // Begin directly in a welcoming warm-pocket or full-groove so opening bars settle warmly
      this.arrangementIndex = Math.random() < 0.65 ? 1 : 2;
      this.barsInArrangement = 0;
      this.arrangementTargetBars = 14 + Math.floor(Math.random() * 7); // 14-20 bars (~45-65s)

      this.stepInBar = 0;
      this.totalBarsPlayed = 0;
      this.barsInSection = 0;
      // Settle into a cohesive 4-to-6 minute track (~72-108 bars at 74 BPM) before evolving
      this.sectionTargetBars = 72 + Math.floor(Math.random() * 37);
      this.sectionMutationPhase = 0;
      this.melodist.startNewSong();
      this.activePhrase = null;
      this.pendingTailEcho = null;
      this.phraseBarCursor = 0;
      this.phraseRestBarsRemaining = Math.random() < 0.45 ? 0 : 1;
      this.prevBarAnticipated = false;
      this.prepareBarDynamics(0);


      this.nextStepTime = now + 0.06;
      this.pausedAt = now;
    }
    if (!this.active) {
      this.nextStepTime = Math.max(now + 0.025, this.nextStepTime + now - this.pausedAt);
      this.retirement.cancel();
      this.active = true;
      if (!this.started) {
        this.rhodesChorusLfo = startSine(this.ctx, 0.31, this.rhodesChorusDepth, now);
        this.wowLfo = startSine(this.ctx, 0.21, this.wowDepth, now);
        this.rhodesReverbBus.start(now);
        this.started = true;
      }
      this.notifyHarmony();
    }
    this.update(keyIndex, bpm, brightness, mixGain, opts);
  }

  stop(immediate = false): void {
    if (this.disposed) return;
    const now = this.ctx.currentTime;
    if (this.active) this.pausedAt = now;
    this.active = false;
    if (!this.started) return;
    smoothParam(this.outputNode.gain, 0, now, 0.05);
    if (immediate) this.retirement.finish();
    else this.retirement.schedule(320);
  }

  private retireSources(): void {
    if (this.rhodesChorusLfo) stopSource(this.rhodesChorusLfo);
    if (this.wowLfo) stopSource(this.wowLfo);
    this.rhodesChorusLfo = this.wowLfo = null;
    this.rhodesReverbBus.stop();
    this.voices.stop();
    this.started = false;
  }

  getSampleBanks(): SampleBank[] {
    if (!this.active) return [];
    const banks = new Set<SampleBank>(['bass']);
    const addKeys = (timbre: KeyTimbreMode) => {
      if (timbre !== 'dusty-rhodes') banks.add('piano');
      if (timbre === 'dusty-rhodes' || timbre === 'layered-keys') banks.add('rhodes');
      if (!this.melodyEnabled) return;
      const style = this.getCurrentArticulation();
      if (timbre === 'piano-guitar' || style === 'sparse-sustain' ||
          (style === 'rolled-strum' && timbre !== 'dusty-rhodes')) {
        banks.add('guitar');
      }
    };
    addKeys(this.getCurrentTimbre());
    if (this.lofiTimbreSetting === 'auto' && this.sectionMutationPhase % 3 === 1 &&
        this.sectionTargetBars - this.barsInSection <= 4) {
      addKeys(TIMBRE_ORDER[(this.timbreIndex + 1) % TIMBRE_ORDER.length]);
    }
    if (this.melodyEnabled) banks.add('shimmer');
    if (this.drumsEnabled && this.lofiGrooveSetting !== 'beatless-drift') banks.add('drums');
    return [...banks];
  }

  update(
    keyIndex: number,
    bpm: number,
    brightness: number,
    mixGain: number,
    opts?: {
      drumsEnabled?: boolean;
      lofiGroove?: LofiGrooveSetting;
      lofiTimbre?: LofiTimbreSetting;
      melodyEnabled?: boolean;
    }
  ): void {
    if (this.disposed) return;
    const now = this.ctx.currentTime;
    const nextKey = normalizeKeyIndex(keyIndex);

    this.bpm = clamp(bpm, 60, 96);
    this.brightness = clamp(brightness, 0, 1);

    if (opts) {
      if (opts.drumsEnabled !== undefined) {
        this.drumsEnabled = opts.drumsEnabled;
      }
      if (opts.lofiGroove !== undefined) {
        this.lofiGrooveSetting = opts.lofiGroove;
      }
      if (opts.lofiTimbre !== undefined) {
        this.lofiTimbreSetting = opts.lofiTimbre;
      }
      if (opts.melodyEnabled !== undefined) {
        this.melodyEnabled = opts.melodyEnabled;
      }
    }

    if (nextKey !== this.keyIndex) {
      this.keyIndex = nextKey;
      if (this.ownsHarmony) {
        this.harmony.lockToLegacyKeyIndex(nextKey);
      }
      this.melodist.startNewSong();
      this.activePhrase = null;
      this.pendingTailEcho = null;
      this.notifyHarmony();
    }

    if (!this.active) return;
    this.applyBrightness(now, 0.06);
    this.applyDrumlessPresence(now, 0.08);
    this.applyArrangementReverb(now, 0.35);
    if (this.active) {
      smoothParam(this.outputNode.gain, clamp(mixGain, 0, 1), now, 0.07);
    }
  }

  setMacroState(openness: number, density: number): void {
    if (this.disposed) return;
    this.macroOpenness = clamp(openness, 0, 1);
    this.macroDensity = clamp(density, 0, 1);
    if (this.active && this.started) {
      this.applyBrightness(this.ctx.currentTime, 0.75);
    }
  }

  /**
   * Jumps immediately to a genuinely fresh harmonic world, Keyboard Timbre, Groove Archetype,
   * Articulation Style, and freshly invented Song Leitmotif.
   */
  nextVariation(): void {
    if (this.disposed) return;
    if (this.ownsHarmony) {
      this.harmony.jumpToFreshWorld('adhd-beta');
    }
    this.grooveIndex = (this.grooveIndex + 1 + Math.floor(Math.random() * 2)) % GROOVE_ORDER.length;
    this.articulationIndex = (this.articulationIndex + 1) % ARTICULATION_ORDER.length;
    this.timbreIndex = (this.timbreIndex + 1) % TIMBRE_ORDER.length;
    this.registerLift = !this.registerLift;
    this.barsInSection = 0;
    this.sectionMutationPhase = 0;
    this.arrangementIndex = 1; // warm-pocket immediate landing
    this.barsInArrangement = 0;
    this.arrangementTargetBars = 14 + Math.floor(Math.random() * 7);
    this.melodist.startNewSong();
    this.activePhrase = null;
    this.pendingTailEcho = null;
    this.phraseRestBarsRemaining = 0;
    const groove = this.getCurrentGroove();
    this.sectionTargetBars = groove.id === 'beatless-drift' ? 16 : 72 + Math.floor(Math.random() * 37);
    this.applyArrangementReverb(this.ctx.currentTime, 0.35);
    this.notifyHarmony();
  }

  /**
   * Evolves ONE musical dimension at a time across 4–6 minute movements (articulation -> timbre -> groove)
   * so songs settle deeply into focus and dissolve imperceptibly into the next rather than abruptly swapping.
   */
  private advanceSection(): void {
    const phase = this.sectionMutationPhase % 3;
    this.sectionMutationPhase++;

    if (phase === 0) {
      // Subtle B-chapter refresh: evolve comping articulation & optional register lift (same timbre & groove!)
      this.articulationIndex =
        (this.articulationIndex + 1 + Math.floor(Math.random() * 2)) %
        ARTICULATION_ORDER.length;
      if (Math.random() < 0.5) {
        this.registerLift = !this.registerLift;
      }
      this.sectionTargetBars = 56 + Math.floor(Math.random() * 28); // ~3.0-4.5 min
    } else if (phase === 1) {
      // Gentle keyboard timbre shift (Felt Piano <-> Layered Keys <-> Wurlitzer) while groove stays anchored
      this.timbreIndex = (this.timbreIndex + 1) % TIMBRE_ORDER.length;
      this.sectionTargetBars = 64 + Math.floor(Math.random() * 32); // ~3.5-5.2 min
    } else {
      // Smooth pocket evolution (85% rhythmic groove, 15% calm beatless-drift interlude)
      const prevGroove = this.grooveIndex;
      if (Math.random() < 0.15) {
        this.grooveIndex = 4; // beatless-drift
        this.articulationIndex = Math.random() < 0.55 ? 2 : 0;
        this.sectionTargetBars = 14 + Math.floor(Math.random() * 7); // ~45-68s calm interlude
      } else {
        const rhythmicGrooves = [0, 1, 2, 3].filter((g) => g !== prevGroove);
        this.grooveIndex = rhythmicGrooves[Math.floor(Math.random() * rhythmicGrooves.length)];
        this.sectionTargetBars = 72 + Math.floor(Math.random() * 37); // ~4.0-6.0 min settled song
      }
      this.applyArrangementReverb(this.ctx.currentTime, 0.9);
    }

    this.barsInSection = 0;
  }

  private advanceArrangementIfDue(): void {
    this.barsInArrangement++;
    if (this.barsInArrangement < this.arrangementTargetBars) return;

    this.barsInArrangement = 0;
    this.arrangementIndex = (this.arrangementIndex + 1) % ARRANGEMENT_FLOW.length;
    const phase = this.getCurrentArrangement();
    if (phase === 'beatless-breath') {
      this.arrangementTargetBars = 4 + Math.floor(Math.random() * 3); // 4-6 bars (~15s) open exhale
    } else if (phase === 'intro-sparse') {
      this.arrangementTargetBars = 4 + Math.floor(Math.random() * 3); // 4-6 bars gentle re-entry
    } else if (phase === 'rim-float') {
      this.arrangementTargetBars = 10 + Math.floor(Math.random() * 7); // 10-16 bars (~35-52s)
    } else {
      this.arrangementTargetBars = 14 + Math.floor(Math.random() * 9); // 14-22 bars (~45-72s) settled pocket
    }
    this.applyArrangementReverb(this.ctx.currentTime, 0.9);
  }

  private prepareBarDynamics(barNumber: number): void {
    const phraseState = this.harmony.getPhraseState();
    const isPhraseEnd = phraseState.stepInPhrase === phraseState.phraseLength - 1;
    const currentChord = this.harmony.getCurrentChord();
    const upcomingChord = this.harmony.peekNextChord();
    const hasSplitBoundary = Boolean(currentChord.beat3Chord || upcomingChord.beat3Chord);

    // Organic per-bar J Dilla pocket sway (+6ms .. +15ms lazy snare/rim feel)
    this.barPocketLagSec = 0.006 + Math.random() * 0.009;
    this.barKickDropBeat3 = barNumber > 0 && Math.random() < 0.36;
    this.barHatAccentParity = (barNumber + (Math.random() < 0.25 ? 1 : 0)) % 2;

    // Beat 4-and chord anticipation push (~14% of bars when melody is enabled; cleanly skips beat-1 re-strike!)
    // Suppressed on beat-3 split bars so split turnarounds & anticipations never collide.
    this.prevBarAnticipated = this.barAnticipatedNextChord;
    const articulation = this.getCurrentArticulation();
    this.barAnticipatedNextChord =
      this.melodyEnabled &&
      !hasSplitBoundary &&
      (articulation === 'rolled-strum' || articulation === 'syncopated-comp') &&
      !this.prevBarAnticipated &&
      Math.random() < 0.14;

    // Bar-4 / Phrase-end organic drummer turnaround fills & J Dilla pocket dropouts
    if (isPhraseEnd && barNumber > 0) {
      const r = Math.random();
      if (r < 0.26) this.barTurnaroundMode = 'ghost-pickup';
      else if (r < 0.48) this.barTurnaroundMode = 'open-lift';
      else if (r < 0.68) this.barTurnaroundMode = 'dilla-dropout';
      else this.barTurnaroundMode = 'none';
    } else {
      this.barTurnaroundMode = 'none';
    }
  }

  /**
   * Lookahead 16th-note scheduler invoked every ~25 ms by SchedulerClock.
   * When `isAudible` is false (e.g. pure Ambient mode), pauses cleanly so LofiSynth consumes
   * zero CPU and never advances the shared GenerativeHarmonyEngine behind AmbientSynth's back.
   */
  tick(isAudible: boolean): void {
    if (this.disposed || !this.active || !this.started || !isAudible) return;

    const now = this.ctx.currentTime;
    const lookaheadSec = 0.12;

    if (this.nextStepTime < now - 0.3) {
      this.nextStepTime = now + 0.05;
    }

    while (this.nextStepTime < now + lookaheadSec) {
      if (this.stepInBar === 0) {
        if (this.totalBarsPlayed > 0) {
          this.barsInSection++;
          this.advanceArrangementIfDue();
          const adv = this.harmony.advanceStep(240 / this.bpm);
          if (adv.modulated) {
            this.melodist.startNewSong();
            this.pendingTailEcho = null;
          }

          if (this.barsInSection >= this.sectionTargetBars) {
            this.advanceSection();
          }

          this.prepareBarDynamics(this.totalBarsPlayed);
          this.notifyHarmony();
        }

        // Manage Song-Level Leitmotif 2-bar phrases + conversational Vibraphone tail echo rests
        if (this.activePhrase) {
          this.phraseBarCursor++;
          if (this.phraseBarCursor >= 2) {
            if (
              this.activePhrase.tailPitches.length > 0 &&
              !this.activePhrase.preferShimmerVoice &&
              Math.random() < 0.48
            ) {
              this.pendingTailEcho = this.activePhrase.tailPitches.slice(0, 2);
            }
            // Brief 1-2 bar breath after a Leitmotif statement; 2-4 bars open studio air after episodes
            this.phraseRestBarsRemaining = this.activePhrase.isLeitmotif
              ? Math.random() < 0.65
                ? 1
                : 2
              : 2 + Math.floor(Math.random() * 3);
            this.activePhrase = null;
            this.phraseBarCursor = 0;
          }
        }

        if (!this.activePhrase && this.melodyEnabled) {
          if (this.phraseRestBarsRemaining > 0) {
            this.phraseRestBarsRemaining--;
          } else {
            const articulation = this.getCurrentArticulation();
            const baseProb =
              articulation === 'sparse-sustain'
                ? 0.8
                : articulation === 'arpeggiated-pulse'
                  ? 0.46
                  : 0.72;
            const phraseProb = clamp(baseProb + (this.macroDensity - 0.5) * 0.22, 0.3, 0.88);
            if (Math.random() < phraseProb) {
              this.activePhrase = this.melodist.composeNextPhrase(
                this.harmony.getCurrentChord(),
                this.harmony.peekNextChord()
              );
              this.phraseBarCursor = 0;
              this.pendingTailEcho = null;
            }
          }
        }
      }

      if (isAudible) {
        this.scheduleStep(this.stepInBar, this.nextStepTime);
      }

      const sixteenthSec = 60 / this.bpm / 4;
      const swing = this.getCurrentGroove().swingRatio;
      const swingOffset =
        this.stepInBar % 2 === 0 ? sixteenthSec * swing : sixteenthSec * (2 - swing);
      this.nextStepTime += swingOffset;

      this.stepInBar++;
      if (this.stepInBar >= 16) {
        this.stepInBar = 0;
        this.totalBarsPlayed++;
      }
    }
  }

  private scheduleStep(stepInBar: number, stepTime: number): void {
    const chord = this.harmony.getCurrentChord();
    const nextChord = this.harmony.peekNextChord();
    const voicing = this.getVoicingForSection(chord.lofiVoicing);
    const beat3Voicing = chord.beat3Chord
      ? this.getVoicingForSection(chord.beat3Chord.lofiVoicing)
      : null;
    const nextVoicing = this.getVoicingForSection(nextChord.lofiVoicing);
    const groove = this.getCurrentGroove();
    const arrangement = this.getCurrentArrangement();
    const articulation = this.getCurrentArticulation();
    const timbre = this.getCurrentTimbre();
    const melodyIsSinging = this.melodyEnabled && this.activePhrase !== null;

    const sixteenthSec = 60 / this.bpm / 4;
    // Non-periodic irrational dynamic velocity tide (no rigid 8-bar sine loop!)
    const barPos = this.totalBarsPlayed + stepInBar / 16;
    const dynBreath =
      1 + 0.075 * Math.sin(barPos * 0.41) + 0.045 * Math.cos(barPos * 0.67);

    // 1. Warm Felt Piano / Layered Keys / Piano+Guitar / Wurlitzer Chord Articulation
    this.scheduleChordArticulation(
      articulation,
      timbre,
      voicing,
      beat3Voicing,
      nextVoicing,
      chord.rootMidi,
      stepInBar,
      stepTime,
      sixteenthSec,
      dynBreath,
      melodyIsSinging
    );

    // 2. Song-Level Leitmotif Right-Hand Melody & Conversational Vibraphone Tail Echo
    if (this.melodyEnabled && this.activePhrase) {
      const stepInPhrase = this.phraseBarCursor * 16 + stepInBar;
      const useShimmer =
        this.activePhrase.preferShimmerVoice &&
        Boolean(this.sampleLoader?.hasInstrument('shimmer'));

      for (const ev of this.activePhrase.events) {
        if (ev.step !== stepInPhrase) continue;

        const micro = (Math.random() - 0.5) * 0.008;
        const t = Math.max(this.ctx.currentTime, stepTime + micro);
        const pan = 0.06 + Math.random() * 0.16;
        const vel = clamp(ev.vel * (0.9 + Math.random() * 0.14) * dynBreath, 0.12, 0.82);
        // Lift lead note cleanly before beat-3 split or barline so it never clashes into the next chord
        const chordBoundaryStep = stepInBar < 8 && chord.beat3Chord ? 7.2 : 14.8;
        const maxLeadDur = Math.max(0.16, (chordBoundaryStep - stepInBar) * sixteenthSec - 0.15);
        const durSec = Math.min(sixteenthSec * ev.durSteps * 0.92, maxLeadDur);

        if (useShimmer && this.triggerShimmerSparkle(
          clamp(ev.midi + 12, 60, 86),
          t,
          Math.min(durSec * 1.08, maxLeadDur),
          vel * 0.82,
          clamp(pan + 0.12, -0.35, 0.35)
        )) continue;

        if (ev.graceMidi !== undefined) {
          const graceTime = Math.max(this.ctx.currentTime, t - 0.022);
          this.triggerLeadVoice(timbre, groove, ev.graceMidi, graceTime, 0.09, vel * 0.45, pan - 0.03);
        }
        this.triggerLeadVoice(timbre, groove, ev.midi, t, durSec, vel, pan);
      }
    } else if (
      this.melodyEnabled &&
      !this.activePhrase &&
      this.pendingTailEcho &&
      this.sampleLoader?.hasInstrument('shimmer') &&
      (stepInBar === 4 || stepInBar === 8)
    ) {
      // Soft octave-up Vibraphone tail echo answering the pianist in the resting bar
      const echoIdx = stepInBar === 4 ? 0 : 1;
      if (echoIdx < this.pendingTailEcho.length) {
        const activeStepChord = stepInBar >= 8 && chord.beat3Chord ? chord.beat3Chord : chord;
        const rawMidi = clamp(this.pendingTailEcho[echoIdx] + 12, 62, 86);
        const safeMidi = snapPitchToPitchClasses(
          rawMidi,
          activeStepChord.guideTonesPc,
          62,
          86
        );
        const echoBoundary = stepInBar < 8 && chord.beat3Chord ? 7.4 : 14.6;
        const echoDur = clamp((echoBoundary - stepInBar) * sixteenthSec - 0.15, 0.24, 1.3);
        const echoVel = clamp((echoIdx === 0 ? 0.3 : 0.25) * dynBreath, 0.16, 0.36);
        this.triggerShimmerSparkle(
          safeMidi,
          Math.max(this.ctx.currentTime, stepTime + 0.008),
          echoDur,
          echoVel,
          0.26 + echoIdx * 0.06
        );
      }
      if (stepInBar === 8 || this.pendingTailEcho.length <= 1) {
        this.pendingTailEcho = null;
      }
    }

    // 3. Syncopated / Walking / Approach-Note Rubner Upright Double Bassist
    const isDrumlessFlow =
      !this.drumsEnabled ||
      groove.id === 'beatless-drift' ||
      arrangement === 'beatless-breath';
    const phraseState = this.harmony.getPhraseState();
    const isPhraseEnd = phraseState.stepInPhrase === phraseState.phraseLength - 1;

    if (chord.beat3Chord) {
      // 2-chords-in-1-bar turnaround: clean root bass on beat 1 -> split chord bass on beat 3 -> approach
      if (stepInBar === 0) {
        this.triggerBass(chord.bassMidi, stepTime, sixteenthSec * 6.4, 0.82 * dynBreath);
      } else if (stepInBar === 8) {
        this.triggerBass(chord.beat3Chord.bassMidi, stepTime, sixteenthSec * 5.4, 0.76 * dynBreath);
      } else if (stepInBar === 14 && (!isDrumlessFlow || Math.random() < 0.55)) {
        const approachMidi = this.harmony.computeBassApproachMidi(
          chord.beat3Chord.bassMidi,
          nextChord.bassMidi
        );
        this.triggerBass(approachMidi, stepTime, sixteenthSec * 1.5, 0.47 * dynBreath);
      }
    } else if (!melodyIsSinging && isPhraseEnd && !isDrumlessFlow) {
      // Conversational walking upright bass fill across the phrase-ending silence
      if (stepInBar === 0) {
        this.triggerBass(chord.bassMidi, stepTime, sixteenthSec * 6.8, 0.82 * dynBreath);
      } else if (stepInBar === 8) {
        const midTarget = Math.round((chord.bassMidi + nextChord.bassMidi) / 2);
        let walkStep = snapPitchToPitchClasses(midTarget, chord.chordScalePc, 33, 48);
        if (walkStep === chord.bassMidi) {
          walkStep = chord.bassMidi + 7 <= 48 ? chord.bassMidi + 7 : clamp(chord.bassMidi - 5, 31, 48);
        }
        this.triggerBass(walkStep, stepTime, sixteenthSec * 3.2, 0.58 * dynBreath);
      } else if (stepInBar === 12) {
        const dir = chord.bassMidi <= nextChord.bassMidi ? -2 : 2;
        const passNote = snapPitchToPitchClasses(
          nextChord.bassMidi + dir,
          chord.chordScalePc,
          31,
          48
        );
        this.triggerBass(passNote, stepTime, sixteenthSec * 1.8, 0.52 * dynBreath);
      } else if (stepInBar === 14) {
        const approachMidi = this.harmony.computeBassApproachMidi(
          chord.bassMidi,
          nextChord.bassMidi
        );
        this.triggerBass(approachMidi, stepTime, sixteenthSec * 1.5, 0.48 * dynBreath);
      }
    } else if (stepInBar === 0) {
      const bassDur = isDrumlessFlow ? sixteenthSec * 11.5 : sixteenthSec * 8.5;
      this.triggerBass(chord.bassMidi, stepTime, bassDur, 0.82 * dynBreath);
    } else if (
      !isDrumlessFlow &&
      ((groove.id === 'minimal-pulse' && stepInBar === 8) ||
        (groove.id !== 'minimal-pulse' &&
          ((stepInBar === 10 && Math.random() < 0.48) ||
            (stepInBar === 6 && Math.random() < 0.24))))
    ) {
      // Occasional syncopated root or warm fifth bounce
      const bounceMidi =
        Math.random() < 0.32 && chord.bassMidi + 7 <= 48 ? chord.bassMidi + 7 : chord.bassMidi;
      this.triggerBass(bounceMidi, stepTime, sixteenthSec * 2.8, 0.5 * dynBreath);
    } else if (
      (stepInBar === 14 && (!isDrumlessFlow || Math.random() < 0.45)) ||
      (stepInBar === 12 && !isDrumlessFlow && Math.random() < 0.2)
    ) {
      // Chromatic half-step or dominant-fifth approach note into the NEXT Markov chord's root
      const approachMidi = this.harmony.computeBassApproachMidi(
        chord.bassMidi,
        nextChord.bassMidi
      );
      this.triggerBass(approachMidi, stepTime, sixteenthSec * 1.6, 0.47 * dynBreath);
    }

    // 4. Living Human Pocket Drummer (multi-bar arcs, ghost snares, turnaround fills, J Dilla dropouts)
    if (!this.drumsEnabled || groove.id === 'beatless-drift' || arrangement === 'beatless-breath') {
      return;
    }

    // J Dilla phrase-end pocket dropout: beats 3 & 4 breathe silently before next downbeat
    if (this.barTurnaroundMode === 'dilla-dropout' && stepInBar >= 8) {
      return;
    }

    const isIntroSparse = arrangement === 'intro-sparse';
    const isRimFloat = arrangement === 'rim-float';
    const isFullGroove = arrangement === 'full-groove';

    // 4a. Kick (steady grounding on beat 1; subtle organic syncopation variation on inner kicks)
    let kickVel = groove.kick[stepInBar];
    if (kickVel > 0 && stepInBar > 0) {
      if (isIntroSparse && stepInBar >= 8) {
        kickVel = 0;
      } else if (this.barKickDropBeat3 && (stepInBar === 7 || stepInBar === 10 || stepInBar === 11)) {
        kickVel *= Math.random() < 0.55 ? 0 : 0.72;
      }
    }
    // Occasional soft syncopated ghost kick on step 13 in full-groove
    if (kickVel === 0 && isFullGroove && stepInBar === 13 && Math.random() < 0.16) {
      kickVel = 0.34;
    }
    if (kickVel > 0) {
      const micro = (Math.random() - 0.5) * 0.006;
      const vel = clamp(kickVel * (0.88 + Math.random() * 0.16) * dynBreath, 0.1, 1);
      this.triggerKick(
        Math.max(this.ctx.currentTime, stepTime + micro),
        vel,
        groove.kickSoftnessHz
      );
    }

    // 4b. Snare + Rimshot (swaps smoothly to woody cross-stick in rim-float/intro-sparse, plus ghost notes)
    const rawSnare = groove.snare[stepInBar];
    if (rawSnare > 0) {
      if (isIntroSparse || isRimFloat) {
        // Replace main snare backbeat with warm wooden cross-stick rimshot
        if (rawSnare > 0.5) {
          const rimVel = clamp(rawSnare * 0.72 * (0.88 + Math.random() * 0.16) * dynBreath, 0.1, 0.85);
          this.triggerRim(stepTime + this.barPocketLagSec, rimVel);
        }
      } else {
        const lag = rawSnare > 0.5 ? this.barPocketLagSec : this.barPocketLagSec * 0.55;
        const vel = clamp(rawSnare * (0.86 + Math.random() * 0.18) * dynBreath, 0.1, 1);
        this.triggerSnare(stepTime + lag, vel);
      }
    } else if (
      !isIntroSparse &&
      !isRimFloat &&
      (stepInBar === 7 || stepInBar === 9 || stepInBar === 15) &&
      Math.random() < (isFullGroove ? 0.36 : 0.24)
    ) {
      // Probabilistic soft ghost snare (snare_soft velocity tier) breaking rigid bar repetition
      const ghostVel = clamp((0.18 + Math.random() * 0.13) * dynBreath, 0.12, 0.35);
      this.triggerSnare(stepTime + this.barPocketLagSec * 0.7, ghostVel);
    }

    // Turnaround soft double-ghost pickup at end of phrase
    if (
      this.barTurnaroundMode === 'ghost-pickup' &&
      (stepInBar === 13 || stepInBar === 15)
    ) {
      const fillVel = stepInBar === 13 ? 0.22 : 0.3;
      if (isRimFloat) {
        this.triggerRim(stepTime + this.barPocketLagSec * 0.6, fillVel * 1.1);
      } else {
        this.triggerSnare(stepTime + this.barPocketLagSec * 0.6, fillVel * dynBreath);
      }
    }

    const rawRim = groove.rim[stepInBar];
    if (rawRim > 0 && (rawRim > 0.5 || Math.random() < 0.72)) {
      const vel = clamp(rawRim * (0.86 + Math.random() * 0.2) * dynBreath, 0.08, 1);
      this.triggerRim(stepTime + this.barPocketLagSec * 0.85, vel);
    }

    // 4c. Closed Hi-Hat (alternating bar accent shading + subtle drop-ins for non-looping texture)
    const rawHat = groove.hat[stepInBar];
    if (rawHat > 0) {
      const skipChance = isIntroSparse ? 0.35 : rawHat < 0.22 ? 0.28 : 0.08;
      if (Math.random() >= skipChance) {
        const micro = (Math.random() - 0.35) * 0.009;
        const parityShade =
          (stepInBar + this.barHatAccentParity * 2) % 4 === 0 ? 1.08 : 0.88;
        const vel = clamp(
          rawHat * parityShade * (0.8 + Math.random() * 0.26) * dynBreath,
          0.06,
          1
        );
        this.triggerClosedHat(Math.max(this.ctx.currentTime, stepTime + micro), vel);
      }
    }

    // 4d. Open Hi-Hat breaths & phrase-end open lifts
    const rawOpenHat = groove.openHat[stepInBar];
    const openLift = this.barTurnaroundMode === 'open-lift' && stepInBar === 14 ? 0.26 : 0;
    const effOpenHat = Math.max(rawOpenHat, openLift);
    if (effOpenHat > 0 && !isIntroSparse && Math.random() < (openLift > 0 ? 0.9 : 0.58)) {
      const micro = (Math.random() - 0.35) * 0.008;
      this.triggerOpenHat(
        Math.max(this.ctx.currentTime, stepTime + micro),
        clamp(effOpenHat * (0.82 + Math.random() * 0.22) * dynBreath, 0.06, 1)
      );
    }

    // 4e. Subtle round-robin studio shaker rustles on off-beat 16ths
    const shakerProb =
      isFullGroove || groove.id === 'minimal-pulse' || groove.id === 'broken-neosoul'
        ? groove.id === 'minimal-pulse'
          ? 0.5
          : 0.34
        : 0.14;
    if (stepInBar % 2 === 1 && Math.random() < shakerProb) {
      const micro = (Math.random() - 0.4) * 0.009;
      const sVel = clamp((0.18 + Math.random() * 0.16) * dynBreath, 0.06, 0.42);
      this.sampleLoader?.playDrum(
        'shaker',
        Math.max(this.ctx.currentTime, stepTime + micro),
        0.13 * sVel,
        this.drumBus,
        0.95 + Math.random() * 0.1,
        5400,
        sVel
      );
    }
  }

  private triggerLeadVoice(
    timbre: KeyTimbreMode,
    groove: GrooveSpec,
    midi: number,
    startTime: number,
    durationSec: number,
    velocity: number,
    pan: number
  ): void {
    if (
      timbre === 'piano-guitar' &&
      this.sampleLoader?.hasInstrument('guitar')
    ) {
      const gMidi = midi > 70 ? midi - 12 : midi;
      this.triggerGuitarNote(clamp(gMidi, 44, 70), startTime, durationSec, velocity * 0.92, pan);
      return;
    }

    if (
      timbre === 'dusty-rhodes' &&
      this.sampleLoader?.hasInstrument('shimmer') &&
      Math.random() < groove.shimmerAccentProb * 0.52 &&
      this.triggerShimmerSparkle(midi, startTime, durationSec, velocity * 0.72, pan)
    ) {
      return;
    }

    if (timbre === 'felt-piano' || timbre === 'layered-keys' || timbre === 'piano-guitar') {
      this.triggerFeltPianoNote(midi, startTime, durationSec, velocity, pan);
    } else {
      this.triggerRhodesNote(midi, startTime, durationSec, velocity, pan);
    }
  }

  private scheduleChordArticulation(
    style: ArticulationStyle,
    timbre: KeyTimbreMode,
    voicing: readonly [number, number, number, number],
    beat3Voicing: readonly [number, number, number, number] | null,
    nextVoicing: readonly [number, number, number, number],
    chordRootMidi: number,
    stepInBar: number,
    stepTime: number,
    sixteenthSec: number,
    dynBreath: number,
    melodyIsSinging: boolean
  ): void {
    // Conversational interplay: gently duck left-hand comping when the right-hand Leitmotif sings
    // Kept at 0.85x so piano chords keep full wooden chest while still letting the melody breathe out front.
    const compDuck = melodyIsSinging ? 0.85 : 1.0;

    // Account for piano/rhodes natural release tail (~0.48–0.62s) so sustain pedal lifts cleanly
    // BEFORE either a beat-3 split chord or the next bar's chord
    const pedalCutoffStep =
      beat3Voicing && stepInBar < 8
        ? 6.8
        : this.barAnticipatedNextChord
          ? 12.6
          : 14.4;
    const cleanDur = (fromStep: number, desiredSteps: number): number => {
      const maxSteps = Math.max(1.2, pedalCutoffStep - fromStep);
      return Math.max(0.16, Math.min(desiredSteps, maxSteps) * sixteenthSec - 0.14);
    };

    // Warm left-hand piano soundboard anchor (G2..E3 tenor octave — above upright bass sub, rich 120-240 Hz body)
    const triggerPianoBodyAnchor = (durSec: number, velScale: number): void => {
      if (timbre === 'dusty-rhodes') return;
      const anchorMidi = clamp(chordRootMidi, 43, 52);
      // Avoid unison doubling with lowest voicing finger
      if (Math.abs(anchorMidi - voicing[0]) < 2) return;
      this.triggerFeltPianoNote(
        anchorMidi,
        stepTime,
        durSec,
        0.46 * velScale * compDuck * dynBreath,
        -0.24
      );
    };

    // When Melody is disabled, hold calm sustained chord comping on beat 1 (+ clean beat-3 split if present)
    if (!this.melodyEnabled) {
      if (stepInBar === 0) {
        const dur = cleanDur(0, beat3Voicing ? 6.6 : 14.0);
        triggerPianoBodyAnchor(dur, 1.0);
        this.triggerKeyChord(timbre, voicing, stepTime, dur, 0.68 * dynBreath, 0.013, false);
      } else if (beat3Voicing && stepInBar === 8) {
        this.triggerKeyChord(
          timbre,
          beat3Voicing,
          stepTime,
          cleanDur(8, 6.2),
          0.64 * dynBreath,
          0.012,
          false
        );
      }
      return;
    }

    // Beat-3 split turnaround chord (2 chords in 1 bar!) for all non-arpeggiated styles
    if (beat3Voicing && style !== 'arpeggiated-pulse' && stepInBar === 8) {
      this.triggerKeyChord(
        timbre,
        beat3Voicing,
        stepTime,
        cleanDur(8, 6.2),
        0.66 * compDuck * dynBreath,
        0.012,
        false
      );
      return;
    }

    // Beat 4-and Harmonic Anticipation Push: strike next chord cleanly on step 14 after old pedal lifted,
    // then hold across beat 1 of the next bar WITHOUT awkward double-hitting!
    if (this.barAnticipatedNextChord && !beat3Voicing && stepInBar === 14) {
      this.triggerKeyChord(
        timbre,
        nextVoicing,
        stepTime,
        Math.max(0.45, sixteenthSec * 11.5),
        0.66 * compDuck * dynBreath,
        0.011,
        false
      );
      return;
    }

    switch (style) {
      case 'rolled-strum': {
        if (stepInBar === 0) {
          if (this.prevBarAnticipated) break; // Already pushed cleanly on previous beat 4-and
          const dur = cleanDur(0, beat3Voicing ? 6.6 : 13.5);
          triggerPianoBodyAnchor(dur, 1.0);
          this.triggerKeyChord(
            timbre,
            voicing,
            stepTime,
            dur,
            0.72 * compDuck * dynBreath,
            0.014,
            false
          );
        } else if (
          stepInBar === 10 &&
          !beat3Voicing &&
          !melodyIsSinging &&
          !this.barAnticipatedNextChord &&
          Math.random() < (timbre === 'piano-guitar' ? 0.62 : 0.44)
        ) {
          const dur = cleanDur(10, 3.8);
          const useGuitarPluck =
            this.sampleLoader?.hasInstrument('guitar') &&
            (timbre === 'piano-guitar' ||
              ((timbre === 'felt-piano' || timbre === 'layered-keys') && Math.random() < 0.42));
          if (useGuitarPluck) {
            this.triggerGuitarNote(voicing[2], stepTime, dur, 0.36 * dynBreath, 0.22);
            this.triggerGuitarNote(voicing[3], stepTime + 0.022, dur, 0.32 * dynBreath, 0.28);
          } else {
            this.triggerKeyNote(timbre, voicing[2], stepTime, dur, 0.33 * dynBreath, 0.12);
            this.triggerKeyNote(
              timbre,
              voicing[3],
              stepTime + 0.014,
              dur,
              0.29 * dynBreath,
              0.22
            );
          }
        }
        break;
      }

      case 'syncopated-comp': {
        if (stepInBar === 0) {
          if (this.prevBarAnticipated) break; // Already pushed cleanly on previous beat 4-and
          const dur = cleanDur(0, 5.5);
          triggerPianoBodyAnchor(dur, 0.9);
          this.triggerKeyChord(
            timbre,
            voicing,
            stepTime,
            dur,
            0.72 * compDuck * dynBreath,
            0.01,
            false
          );
        } else if (stepInBar === 6 && !beat3Voicing && !melodyIsSinging && Math.random() < 0.56) {
          if (timbre === 'piano-guitar' && this.sampleLoader?.hasInstrument('guitar')) {
            const dur = cleanDur(6, 3.6);
            this.triggerGuitarNote(voicing[1], stepTime, dur, 0.36 * dynBreath, 0.18);
            this.triggerGuitarNote(voicing[3], stepTime + 0.018, dur, 0.34 * dynBreath, 0.26);
          } else {
            this.triggerKeyChord(
              timbre,
              voicing,
              stepTime,
              cleanDur(6, 3.6),
              0.41 * dynBreath,
              0.01,
              false
            );
          }
        } else if (
          stepInBar === 10 &&
          !beat3Voicing &&
          !melodyIsSinging &&
          !this.barAnticipatedNextChord &&
          Math.random() < 0.64
        ) {
          this.triggerKeyChord(
            timbre,
            voicing,
            stepTime,
            cleanDur(10, 4.0),
            0.46 * dynBreath,
            0.011,
            false
          );
        }
        break;
      }

      case 'arpeggiated-pulse': {
        const arpSteps: readonly number[] = [0, 3, 6, 8, 11, 14];
        const idx = arpSteps.indexOf(stepInBar);
        if (idx >= 0) {
          const activeVoicing = beat3Voicing && stepInBar >= 8 ? beat3Voicing : voicing;
          if (stepInBar === 0 || (beat3Voicing && stepInBar === 8)) {
            const holdSteps = beat3Voicing ? 5.8 : 9.5;
            if (stepInBar === 0) triggerPianoBodyAnchor(cleanDur(0, holdSteps), 0.85);
            this.triggerKeyNote(
              timbre,
              activeVoicing[0],
              stepTime,
              cleanDur(stepInBar, holdSteps),
              0.56 * compDuck * dynBreath,
              -0.2
            );
            this.triggerKeyNote(
              timbre,
              activeVoicing[1],
              stepTime + 0.012,
              cleanDur(stepInBar, holdSteps - 0.5),
              0.48 * compDuck * dynBreath,
              -0.06
            );
          } else {
            const voiceOrders = [
              [0, 2, 1, 3, 2, 3],
              [0, 1, 3, 2, 3, 1],
              [0, 3, 2, 1, 2, 3],
            ];
            const order = voiceOrders[this.totalBarsPlayed % voiceOrders.length];
            const midi = activeVoicing[order[idx]];
            const pan = -0.18 + (idx / 5) * 0.38;
            const vel = (idx === 3 ? 0.5 : 0.37) * compDuck * dynBreath;
            const micro = (Math.random() - 0.5) * 0.005;
            const t = Math.max(this.ctx.currentTime, stepTime + micro);
            const dur = cleanDur(stepInBar, 4.5);

            if (
              timbre === 'piano-guitar' &&
              idx >= 2 &&
              this.sampleLoader?.hasInstrument('guitar')
            ) {
              this.triggerGuitarNote(midi, t, dur, vel * 0.9, clamp(pan + 0.08, -0.35, 0.35));
              return;
            }
            const playedShimmer = idx >= 3 && !melodyIsSinging &&
              this.sampleLoader?.hasInstrument('shimmer') && Math.random() < 0.32 &&
              this.triggerShimmerSparkle(midi + 12, t, dur, vel * 0.58, pan);
            if (!playedShimmer) this.triggerKeyNote(timbre, midi, t, dur, vel, pan);
          }
        }
        break;
      }

      case 'sparse-sustain': {
        if (stepInBar === 0) {
          const dur = cleanDur(0, beat3Voicing ? 6.6 : 13.8);
          triggerPianoBodyAnchor(dur, 1.05);
          this.triggerKeyChord(
            timbre,
            voicing,
            stepTime,
            dur,
            0.66 * compDuck * dynBreath,
            0.015,
            false
          );
        } else if (
          stepInBar === 6 &&
          !beat3Voicing &&
          !melodyIsSinging &&
          this.sampleLoader?.hasInstrument('guitar') &&
          (timbre === 'piano-guitar' || Math.random() < 0.32)
        ) {
          const dur = cleanDur(6, 5.2);
          this.triggerGuitarNote(voicing[2], stepTime, dur, 0.34 * dynBreath, 0.24);
        }
        break;
      }
    }
  }

  private triggerKeyChord(
    timbre: KeyTimbreMode,
    voicing: readonly [number, number, number, number],
    startTime: number,
    durationSec: number,
    baseVelocity: number,
    rollStepSec: number,
    reverse: boolean
  ): void {
    const pans = [-0.22, -0.07, 0.08, 0.22];
    for (let i = 0; i < voicing.length; i++) {
      const idx = reverse ? voicing.length - 1 - i : i;
      // Tight, pocketed hand roll (30–45ms total span across 4 fingers, never dragging behind beat 1)
      const rollOffset = i * (rollStepSec + Math.random() * 0.003);
      const vel = clamp(baseVelocity * (0.88 + Math.random() * 0.15), 0.08, 1);
      this.triggerKeyNote(
        timbre,
        voicing[idx],
        startTime + rollOffset,
        durationSec,
        vel,
        pans[idx]
      );
    }
  }

  private triggerKeyNote(
    timbre: KeyTimbreMode,
    midi: number,
    startTime: number,
    durationSec: number,
    velocity: number,
    pan: number
  ): void {
    if (timbre === 'felt-piano' || timbre === 'piano-guitar') {
      this.triggerFeltPianoNote(midi, startTime, durationSec, velocity, pan);
    } else if (timbre === 'layered-keys') {
      this.triggerFeltPianoNote(midi, startTime, durationSec, velocity * 0.82, pan);
      this.triggerRhodesNote(midi, startTime + 0.004, durationSec, velocity * 0.42, -pan * 0.7);
    } else {
      this.triggerRhodesNote(midi, startTime, durationSec, velocity, pan);
    }
  }

  private triggerGuitarNote(
    midi: number,
    startTime: number,
    durationSec: number,
    velocity: number,
    pan: number
  ): void {
    const played = this.sampleLoader?.playNote(
      'guitar',
      clamp(midi, 40, 72),
      startTime,
      0.16 * velocity,
      durationSec,
      this.guitarPannerPool.pick(pan),
      (Math.random() - 0.5) * 3.2,
      velocity
    );
    if (!played) this.triggerFeltPianoNote(midi, startTime, durationSec, velocity * 0.85, pan);
  }

  private triggerFeltPianoNote(
    midi: number,
    startTime: number,
    durationSec: number,
    velocity: number,
    pan: number
  ): void {
    if (this.sampleLoader?.hasInstrument('piano')) {
      const detuneCents = (Math.random() - 0.5) * 3.5;
      const played = this.sampleLoader.playNote(
        'piano',
        midi,
        startTime,
        0.19 * velocity,
        durationSec,
        this.pianoPannerPool.pick(pan),
        detuneCents,
        velocity
      );
      if (played) return;
    }

    this.triggerRhodesNote(midi, startTime, durationSec, velocity, pan, false);
  }

  private triggerShimmerSparkle(
    midi: number,
    startTime: number,
    durationSec: number,
    velocity: number,
    pan: number
  ): boolean {
    return this.sampleLoader?.playNote(
      'shimmer',
      midi,
      startTime,
      0.1 * velocity,
      durationSec,
      this.rhodesPannerPool.pick(pan),
      (Math.random() - 0.5) * 4,
      velocity * 0.85
    ) ?? false;
  }

  private triggerRhodesNote(
    midi: number,
    startTime: number,
    durationSec: number,
    velocity: number,
    pan: number,
    useSamples = true
  ): void {
    if (useSamples && this.sampleLoader?.hasInstrument('rhodes')) {
      const detuneCents = (Math.random() - 0.5) * 3.2;
      const played = this.sampleLoader.playNote(
        'rhodes',
        midi,
        startTime,
        0.16 * velocity,
        durationSec,
        this.rhodesPannerPool.pick(pan),
        detuneCents,
        velocity
      );
      if (played) return;
    }

    const freq = midiToHz(midi);

    const carrier = this.ctx.createOscillator();
    carrier.type = 'sine';
    carrier.frequency.setValueAtTime(freq, startTime);

    const fmMod = this.ctx.createOscillator();
    fmMod.type = 'sine';
    fmMod.frequency.setValueAtTime(freq * 2, startTime);

    const fmIndex = this.ctx.createGain();
    const tineAmount = freq * 0.58 * velocity * (0.45 + 0.55 * this.brightness);
    fmIndex.gain.setValueAtTime(tineAmount, startTime);
    fmIndex.gain.exponentialRampToValueAtTime(0.5, startTime + 0.22);

    const warmBody = this.ctx.createOscillator();
    warmBody.type = 'triangle';
    warmBody.frequency.setValueAtTime(freq, startTime);

    const warmBodyGain = this.ctx.createGain();
    warmBodyGain.gain.setValueAtTime(0.14, startTime);

    const env = this.ctx.createGain();
    const peak = 0.13 * velocity;
    env.gain.setValueAtTime(0.0001, startTime);
    env.gain.linearRampToValueAtTime(peak, startTime + 0.014);
    env.gain.exponentialRampToValueAtTime(peak * 0.42, startTime + 0.28);
    env.gain.exponentialRampToValueAtTime(0.0001, startTime + durationSec);

    const panner = this.ctx.createStereoPanner();
    panner.pan.setValueAtTime(pan, startTime);

    fmMod.connect(fmIndex);
    fmIndex.connect(carrier.frequency);

    carrier.connect(env);
    warmBody.connect(warmBodyGain);
    warmBodyGain.connect(env);
    env.connect(panner);
    panner.connect(this.rhodesBus);

    const stopAt = startTime + durationSec + 0.06;
    carrier.start(startTime);
    fmMod.start(startTime);
    warmBody.start(startTime);
    carrier.stop(stopAt);
    fmMod.stop(stopAt);
    warmBody.stop(stopAt);

    this.voices.track(carrier, () => {
      carrier.disconnect();
      fmMod.disconnect();
      fmIndex.disconnect();
      warmBody.disconnect();
      warmBodyGain.disconnect();
      env.disconnect();
      panner.disconnect();
    }, fmMod, warmBody);
  }

  private triggerBass(
    midi: number,
    startTime: number,
    durationSec: number,
    velocity: number
  ): void {
    if (
      this.sampleLoader?.playNote(
        'bass',
        midi,
        startTime,
        0.3 * velocity,
        durationSec,
        this.bassBus,
        (Math.random() - 0.5) * 2.5,
        velocity
      )
    ) {
      return;
    }

    const freq = midiToHz(midi);
    const subOsc = this.ctx.createOscillator();
    subOsc.type = 'sine';
    subOsc.frequency.setValueAtTime(freq, startTime);

    const warmOsc = this.ctx.createOscillator();
    warmOsc.type = 'triangle';
    warmOsc.frequency.setValueAtTime(freq, startTime);

    const warmFilter = this.ctx.createBiquadFilter();
    warmFilter.type = 'lowpass';
    warmFilter.frequency.setValueAtTime(220, startTime);
    warmFilter.Q.setValueAtTime(0.7, startTime);

    const warmGain = this.ctx.createGain();
    warmGain.gain.setValueAtTime(0.28, startTime);

    const env = this.ctx.createGain();
    const peak = 0.26 * velocity;
    env.gain.setValueAtTime(0.0001, startTime);
    env.gain.linearRampToValueAtTime(peak, startTime + 0.02);
    env.gain.exponentialRampToValueAtTime(peak * 0.7, startTime + durationSec * 0.65);
    env.gain.exponentialRampToValueAtTime(0.0001, startTime + durationSec);

    subOsc.connect(env);
    warmOsc.connect(warmFilter);
    warmFilter.connect(warmGain);
    warmGain.connect(env);
    env.connect(this.bassBus);

    const stopAt = startTime + durationSec + 0.05;
    subOsc.start(startTime);
    warmOsc.start(startTime);
    subOsc.stop(stopAt);
    warmOsc.stop(stopAt);

    this.voices.track(subOsc, () => {
      subOsc.disconnect();
      warmOsc.disconnect();
      warmFilter.disconnect();
      warmGain.disconnect();
      env.disconnect();
    }, warmOsc);
  }

  private triggerKick(startTime: number, velocity: number, softnessHz: number): void {
    // Subtle analog console kick-to-keys sidechain breath (~1.6 dB max on strong kicks)
    if (velocity >= 0.45) {
      const dip = 1 - clamp((velocity - 0.35) * 0.28, 0.05, 0.18);
      const sc = this.keysSidechainGain.gain;
      const t0 = Math.max(this.ctx.currentTime, startTime);
      sc.cancelScheduledValues(t0);
      sc.setValueAtTime(1.0, t0);
      sc.linearRampToValueAtTime(dip, t0 + 0.014);
      sc.setTargetAtTime(1.0, t0 + 0.022, 0.095);
    }

    if (this.sampleLoader?.hasDrum('kick')) {
      const rate = 0.94 + Math.random() * 0.08;
      const lpHz = softnessHz < 190 ? softnessHz : 220 + velocity * 340;
      if (
        this.sampleLoader.playDrum(
          'kick',
          startTime,
          (softnessHz < 190 ? 0.45 : 0.48) * velocity,
          this.drumBus,
          rate,
          lpHz,
          velocity
        )
      ) {
        return;
      }
    }

    const osc = this.ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(114, startTime);
    osc.frequency.exponentialRampToValueAtTime(46, startTime + 0.072);
    osc.frequency.exponentialRampToValueAtTime(38, startTime + 0.24);

    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(softnessHz, startTime);

    const env = this.ctx.createGain();
    const peak = 0.46 * velocity;
    env.gain.setValueAtTime(0.0001, startTime);
    env.gain.linearRampToValueAtTime(peak, startTime + 0.005);
    env.gain.exponentialRampToValueAtTime(0.0001, startTime + 0.28);

    osc.connect(lp);
    lp.connect(env);
    env.connect(this.drumBus);

    osc.start(startTime);
    osc.stop(startTime + 0.32);
    this.voices.track(osc, () => {
      osc.disconnect();
      lp.disconnect();
      env.disconnect();
    });
  }

  private triggerSnare(startTime: number, velocity: number): void {
    const rate = 0.92 + Math.random() * 0.1;
    const snareLpHz = 2200 + velocity * 3400 + (Math.random() - 0.5) * 320;
    if (
      this.sampleLoader?.playDrum(
        'snare',
        startTime,
        0.31 * velocity,
        this.drumBus,
        rate,
        snareLpHz,
        velocity
      )
    ) {
      return;
    }

    const noise = this.ctx.createBufferSource();
    noise.buffer = this.drumNoiseBuffer;

    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(1450 + velocity * 450, startTime);
    bp.Q.setValueAtTime(0.9, startTime);

    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(3800, startTime);

    const noiseEnv = this.ctx.createGain();
    const noisePeak = 0.22 * velocity;
    noiseEnv.gain.setValueAtTime(0.0001, startTime);
    noiseEnv.gain.linearRampToValueAtTime(noisePeak, startTime + 0.004);
    noiseEnv.gain.exponentialRampToValueAtTime(0.0001, startTime + 0.16);

    const bodyOsc = this.ctx.createOscillator();
    bodyOsc.type = 'triangle';
    bodyOsc.frequency.setValueAtTime(188, startTime);
    bodyOsc.frequency.exponentialRampToValueAtTime(126, startTime + 0.065);

    const bodyEnv = this.ctx.createGain();
    const bodyPeak = 0.17 * velocity;
    bodyEnv.gain.setValueAtTime(0.0001, startTime);
    bodyEnv.gain.linearRampToValueAtTime(bodyPeak, startTime + 0.003);
    bodyEnv.gain.exponentialRampToValueAtTime(0.0001, startTime + 0.11);

    const panner = this.ctx.createStereoPanner();
    panner.pan.setValueAtTime(-0.08, startTime);

    noise.connect(bp);
    bp.connect(lp);
    lp.connect(noiseEnv);
    noiseEnv.connect(panner);

    bodyOsc.connect(bodyEnv);
    bodyEnv.connect(panner);
    panner.connect(this.drumBus);

    noise.start(startTime, Math.random() * 0.4, 0.22);
    bodyOsc.start(startTime);
    bodyOsc.stop(startTime + 0.15);

    this.voices.track(noise, () => {
      noise.disconnect();
      bp.disconnect();
      lp.disconnect();
      noiseEnv.disconnect();
      bodyOsc.disconnect();
      bodyEnv.disconnect();
      panner.disconnect();
    }, bodyOsc);
  }

  private triggerRim(startTime: number, velocity: number): void {
    const rate = 0.93 + Math.random() * 0.12;
    const rimLpHz = 2800 + velocity * 3000 + (Math.random() - 0.5) * 280;
    if (
      this.sampleLoader?.playDrum(
        'rim',
        startTime,
        0.21 * velocity,
        this.drumBus,
        rate,
        rimLpHz,
        velocity
      )
    ) {
      return;
    }

    const osc = this.ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(640, startTime);
    osc.frequency.exponentialRampToValueAtTime(340, startTime + 0.025);

    const env = this.ctx.createGain();
    env.gain.setValueAtTime(0.0001, startTime);
    env.gain.linearRampToValueAtTime(0.14 * velocity, startTime + 0.002);
    env.gain.exponentialRampToValueAtTime(0.0001, startTime + 0.045);

    osc.connect(env);
    env.connect(this.drumBus);
    osc.start(startTime);
    osc.stop(startTime + 0.06);
    this.voices.track(osc, () => {
      osc.disconnect();
      env.disconnect();
    });
  }

  private triggerClosedHat(startTime: number, velocity: number): void {
    const rate = 0.94 + Math.random() * 0.11;
    const hatLpHz = 4600 + velocity * 4200 + (Math.random() - 0.5) * 450;
    if (
      this.sampleLoader?.playDrum(
        'hatClosed',
        startTime,
        0.14 * velocity,
        this.drumBus,
        rate,
        hatLpHz,
        velocity
      )
    ) {
      return;
    }

    const noise = this.ctx.createBufferSource();
    noise.buffer = this.drumNoiseBuffer;

    const hp = this.ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.setValueAtTime(6200, startTime);

    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(10500, startTime);

    const env = this.ctx.createGain();
    const decay = 0.028 + velocity * 0.024;
    env.gain.setValueAtTime(0.0001, startTime);
    env.gain.linearRampToValueAtTime(0.09 * velocity, startTime + 0.002);
    env.gain.exponentialRampToValueAtTime(0.0001, startTime + decay);

    const panner = this.ctx.createStereoPanner();
    panner.pan.setValueAtTime(0.18 + (Math.random() - 0.5) * 0.14, startTime);

    noise.connect(hp);
    hp.connect(lp);
    lp.connect(env);
    env.connect(panner);
    panner.connect(this.drumBus);

    noise.start(startTime, Math.random() * 0.5, decay + 0.03);
    this.voices.track(noise, () => {
      noise.disconnect();
      hp.disconnect();
      lp.disconnect();
      env.disconnect();
      panner.disconnect();
    });
  }

  private triggerOpenHat(startTime: number, velocity: number): void {
    const rate = 0.93 + Math.random() * 0.09;
    const hatLpHz = 5200 + velocity * 3800;
    if (
      this.sampleLoader?.playDrum(
        'hatOpen',
        startTime,
        0.12 * velocity,
        this.drumBus,
        rate,
        hatLpHz,
        velocity
      )
    ) {
      return;
    }

    const noise = this.ctx.createBufferSource();
    noise.buffer = this.drumNoiseBuffer;

    const hp = this.ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.setValueAtTime(5800, startTime);

    const env = this.ctx.createGain();
    env.gain.setValueAtTime(0.0001, startTime);
    env.gain.linearRampToValueAtTime(0.065 * velocity, startTime + 0.004);
    env.gain.exponentialRampToValueAtTime(0.0001, startTime + 0.18);

    noise.connect(hp);
    hp.connect(env);
    env.connect(this.drumBus);
    noise.start(startTime, Math.random() * 0.4, 0.22);
    this.voices.track(noise, () => {
      noise.disconnect();
      hp.disconnect();
      env.disconnect();
    });
  }

  private buildDrumNoiseBuffer(): AudioBuffer {
    const length = Math.floor(this.ctx.sampleRate * 1.2);
    const buffer = this.ctx.createBuffer(1, length, this.ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buffer;
  }

  private applyBrightness(now: number, tau: number): void {
    const effectiveBright = clamp(
      this.brightness + (this.macroOpenness - 0.5) * 0.2,
      0,
      1
    );
    // Open-air warm tape roll-off (1150 Hz dark -> 8200 Hz open studio air, never muffled)
    const cutoff = 1150 * Math.pow(8200 / 1150, effectiveBright);
    smoothParam(this.warmthFilter.frequency, cutoff, now, tau);
    // Warm Salamander felt-piano cutoff (1750 Hz dark -> 5400 Hz luminous felt)
    const feltCutoff = 1750 * Math.pow(5400 / 1750, effectiveBright);
    smoothParam(this.pianoFeltFilter.frequency, feltCutoff, now, tau);
    // Warm fingerpicked acoustic guitar cutoff (2100 Hz dark -> 4800 Hz wooden sheen)
    const guitarCutoff = 2100 * Math.pow(4800 / 2100, effectiveBright);
    smoothParam(this.guitarWarmFilter.frequency, guitarCutoff, now, tau);
    smoothParam(
      this.drumDustFilter.frequency,
      4400 + effectiveBright * 4200,
      now,
      tau
    );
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

    this.pianoPannerPool.dispose();
    this.pianoBus.disconnect();
    this.pianoWoodShelf.disconnect();
    this.pianoWarmBody.disconnect();
    this.pianoFeltFilter.disconnect();
    this.guitarPannerPool.dispose();
    this.guitarBus.disconnect();
    this.guitarBodyShelf.disconnect();
    this.guitarWarmFilter.disconnect();
    this.rhodesPannerPool.dispose();
    this.rhodesBus.disconnect();
    this.rhodesChorusDelay.disconnect();
    this.rhodesChorusDepth.disconnect();
    this.rhodesChorusWet.disconnect();
    this.rhodesReverbBus.dispose();
    this.bassBus.disconnect();
    this.bassWarmFilter.disconnect();
    this.drumBus.disconnect();
    this.drumDustFilter.disconnect();
    this.keysSidechainGain.disconnect();
    this.preTapeBus.disconnect();
    this.tapeSaturator.disconnect();
    this.tapeDelay.disconnect();
    this.wowDepth.disconnect();
    this.warmthFilter.disconnect();
    this.outputNode.disconnect();
  }
}
