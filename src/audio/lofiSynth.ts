import type { HarmonyInfo } from './ambientSynth';
import type { SampleLoader } from './sampleLoader';
import {
  clamp,
  createReverbImpulseResponse,
  createWarmSaturationCurve,
  getKeyDefinition,
  midiToHz,
  normalizeKeyIndex,
  smoothParam,
} from './utils';

interface LofiChord {
  name: string;
  /** Bass root MIDI (octave 2, ~36–47) */
  bassMidi: number;
  /** 4-note smooth jazz voice-led Rhodes voicing (tight shared-tone guide-tone motion) */
  voicing: readonly [number, number, number, number];
  /** Optional passing bass note MIDI for beat 4 pickup */
  pickupMidi: number;
}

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

interface GrooveSpec {
  id: GrooveArchetype;
  swingRatio: number; // > 1 pushes odd 16ths late (e.g. 1.13 = warm J-Dilla swing, 1.04 = tight focus pulse)
  kick: readonly number[];
  snare: readonly number[];
  rim: readonly number[];
  hat: readonly number[];
  openHat: readonly number[];
  /** Soft muted kick LP cutoff (lower for Brain.fm-style minimal-pulse) */
  kickSoftnessHz: number;
  /** Optional floating kalimba accent probability per bar */
  kalimbaAccentProb: number;
}

const GROOVE_ORDER: readonly GrooveArchetype[] = [
  'minimal-pulse',
  'boom-bap',
  'halftime-rim',
  'broken-neosoul',
  'beatless-drift',
];

const ARTICULATION_ORDER: readonly ArticulationStyle[] = [
  'rolled-strum',
  'syncopated-comp',
  'arpeggiated-pulse',
  'sparse-sustain',
];

const GROOVE_SPECS: Record<GrooveArchetype, GrooveSpec> = {
  // 1. Classic warm dusty boom-bap pocket
  'boom-bap': {
    id: 'boom-bap',
    swingRatio: 1.14,
    kick: [0.92, 0, 0, 0, 0, 0, 0, 0.5, 0, 0, 0.8, 0, 0, 0, 0.32, 0],
    snare: [0, 0, 0, 0, 0.8, 0, 0, 0, 0, 0, 0, 0, 0.84, 0, 0, 0.2],
    rim: [0, 0, 0, 0, 0, 0, 0, 0.24, 0, 0.18, 0, 0, 0, 0, 0, 0],
    hat: [0.5, 0, 0.3, 0, 0.44, 0, 0.34, 0.16, 0.48, 0, 0.32, 0, 0.44, 0, 0, 0.18],
    openHat: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0.24, 0],
    kickSoftnessHz: 240,
    kalimbaAccentProb: 0.22,
  },
  // 2. Spacious half-time pocket: wooden rimshot on beat 3, open air, floating kalimba
  'halftime-rim': {
    id: 'halftime-rim',
    swingRatio: 1.12,
    kick: [0.88, 0, 0, 0, 0, 0, 0.44, 0, 0, 0, 0, 0.38, 0, 0, 0, 0],
    snare: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    rim: [0, 0, 0, 0, 0, 0, 0, 0, 0.72, 0, 0, 0, 0, 0, 0.24, 0],
    hat: [0.36, 0, 0, 0.22, 0.32, 0, 0.26, 0, 0.4, 0, 0.22, 0, 0.3, 0, 0, 0.18],
    openHat: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0.28, 0],
    kickSoftnessHz: 210,
    kalimbaAccentProb: 0.72,
  },
  // 3. Brain.fm-style hypnotic Focus groove: muted low kick pulse, soft syncopated hats, NO heavy snare backbeat
  'minimal-pulse': {
    id: 'minimal-pulse',
    swingRatio: 1.05,
    kick: [0.74, 0, 0, 0, 0.56, 0, 0, 0, 0.7, 0, 0, 0.3, 0.54, 0, 0, 0],
    snare: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    rim: [0, 0, 0, 0.22, 0, 0, 0.28, 0, 0, 0, 0.24, 0, 0, 0, 0.26, 0],
    hat: [0.24, 0.14, 0.36, 0.12, 0.24, 0.14, 0.34, 0.15, 0.24, 0.14, 0.36, 0.12, 0.24, 0.16, 0.34, 0.14],
    openHat: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    kickSoftnessHz: 155,
    kalimbaAccentProb: 0.4,
  },
  // 4. Syncopated off-beat Neo-Soul / Dilla pocket
  'broken-neosoul': {
    id: 'broken-neosoul',
    swingRatio: 1.16,
    kick: [0.9, 0, 0, 0.44, 0, 0, 0.52, 0, 0, 0.76, 0, 0, 0, 0.42, 0, 0],
    snare: [0, 0, 0, 0, 0.72, 0, 0, 0.2, 0, 0, 0, 0, 0.78, 0, 0, 0.24],
    rim: [0, 0, 0.24, 0, 0, 0, 0, 0, 0, 0, 0.3, 0, 0, 0, 0.22, 0],
    hat: [0.44, 0, 0.28, 0.18, 0.4, 0, 0, 0.22, 0.46, 0, 0.3, 0, 0.42, 0.16, 0.32, 0],
    openHat: [0, 0, 0, 0, 0, 0, 0.26, 0, 0, 0, 0, 0, 0, 0, 0, 0.2],
    kickSoftnessHz: 225,
    kalimbaAccentProb: 0.35,
  },
  // 5. Beatless drift: drums drop out completely for 8–12 bars of floating Rhodes + bass + kalimba swells
  'beatless-drift': {
    id: 'beatless-drift',
    swingRatio: 1.08,
    kick: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    snare: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    rim: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    hat: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    openHat: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    kickSoftnessHz: 180,
    kalimbaAccentProb: 0.82,
  },
};

/**
 * 16 varied 4-bar jazz/lo-fi progressions (4 per key across Cm, Dm, Fmaj, Gm)
 * with genuine shared-tone minimal-movement jazz voice-leading.
 */
const LOFI_PROGRESSIONS: readonly (readonly (readonly LofiChord[])[])[] = [
  // 0: C minor
  [
    [
      { name: 'Cm9', bassMidi: 36, voicing: [51, 55, 58, 62], pickupMidi: 43 },
      { name: 'Fm9', bassMidi: 41, voicing: [51, 55, 56, 60], pickupMidi: 44 },
      { name: 'Abmaj7', bassMidi: 44, voicing: [51, 55, 60, 63], pickupMidi: 43 },
      { name: 'G7b13', bassMidi: 43, voicing: [50, 53, 59, 63], pickupMidi: 41 },
    ],
    [
      { name: 'Cm9', bassMidi: 36, voicing: [51, 55, 58, 62], pickupMidi: 39 },
      { name: 'Ebmaj9', bassMidi: 39, voicing: [50, 53, 55, 58], pickupMidi: 44 },
      { name: 'Abmaj9', bassMidi: 44, voicing: [51, 55, 58, 60], pickupMidi: 41 },
      { name: 'Dm7b5', bassMidi: 38, voicing: [50, 53, 56, 60], pickupMidi: 43 },
    ],
    [
      { name: 'Fm9', bassMidi: 41, voicing: [51, 55, 56, 60], pickupMidi: 46 },
      { name: 'Bb13', bassMidi: 46, voicing: [50, 53, 56, 60], pickupMidi: 43 },
      { name: 'Ebmaj9', bassMidi: 39, voicing: [50, 53, 55, 62], pickupMidi: 38 },
      { name: 'Cm9', bassMidi: 36, voicing: [51, 55, 58, 62], pickupMidi: 43 },
    ],
    [
      { name: 'Cm11', bassMidi: 36, voicing: [51, 53, 58, 62], pickupMidi: 43 },
      { name: 'Gm9', bassMidi: 43, voicing: [50, 53, 57, 62], pickupMidi: 44 },
      { name: 'Abmaj7', bassMidi: 44, voicing: [51, 55, 56, 60], pickupMidi: 46 },
      { name: 'Bb6/9', bassMidi: 46, voicing: [50, 55, 58, 60], pickupMidi: 43 },
    ],
  ],
  // 1: D minor
  [
    [
      { name: 'Dm9', bassMidi: 38, voicing: [52, 53, 57, 60], pickupMidi: 45 },
      { name: 'G13', bassMidi: 43, voicing: [52, 53, 57, 59], pickupMidi: 41 },
      { name: 'Cmaj9', bassMidi: 36, voicing: [50, 52, 55, 59], pickupMidi: 43 },
      { name: 'A7alt', bassMidi: 45, voicing: [49, 53, 55, 60], pickupMidi: 43 },
    ],
    [
      { name: 'Dm9', bassMidi: 38, voicing: [53, 57, 60, 64], pickupMidi: 43 },
      { name: 'Gm9', bassMidi: 43, voicing: [53, 57, 58, 62], pickupMidi: 46 },
      { name: 'Bbmaj7', bassMidi: 46, voicing: [53, 57, 62, 65], pickupMidi: 45 },
      { name: 'A7b13', bassMidi: 45, voicing: [52, 55, 61, 65], pickupMidi: 43 },
    ],
    [
      { name: 'Gm9', bassMidi: 43, voicing: [53, 57, 58, 62], pickupMidi: 48 },
      { name: 'C13', bassMidi: 36, voicing: [52, 55, 58, 62], pickupMidi: 41 },
      { name: 'Fmaj9', bassMidi: 41, voicing: [52, 55, 57, 60], pickupMidi: 40 },
      { name: 'Dm9', bassMidi: 38, voicing: [52, 53, 57, 60], pickupMidi: 45 },
    ],
    [
      { name: 'Dm11', bassMidi: 38, voicing: [53, 55, 60, 64], pickupMidi: 45 },
      { name: 'Am9', bassMidi: 45, voicing: [52, 55, 59, 64], pickupMidi: 46 },
      { name: 'Bbmaj9', bassMidi: 46, voicing: [53, 57, 60, 62], pickupMidi: 48 },
      { name: 'C9sus4', bassMidi: 36, voicing: [53, 55, 58, 62], pickupMidi: 45 },
    ],
  ],
  // 2: F major
  [
    [
      { name: 'Fmaj9', bassMidi: 41, voicing: [52, 55, 57, 60], pickupMidi: 45 },
      { name: 'Dm9', bassMidi: 38, voicing: [52, 53, 57, 60], pickupMidi: 43 },
      { name: 'Gm9', bassMidi: 43, voicing: [53, 57, 58, 62], pickupMidi: 48 },
      { name: 'C13', bassMidi: 36, voicing: [52, 55, 58, 62], pickupMidi: 43 },
    ],
    [
      { name: 'Bbmaj9', bassMidi: 46, voicing: [53, 57, 60, 62], pickupMidi: 45 },
      { name: 'Am7', bassMidi: 45, voicing: [52, 55, 60, 64], pickupMidi: 43 },
      { name: 'Gm9', bassMidi: 43, voicing: [53, 57, 58, 62], pickupMidi: 48 },
      { name: 'C9sus4', bassMidi: 36, voicing: [53, 55, 58, 62], pickupMidi: 43 },
    ],
    [
      { name: 'Fmaj9', bassMidi: 41, voicing: [52, 55, 57, 60], pickupMidi: 45 },
      { name: 'A7b13', bassMidi: 45, voicing: [52, 55, 58, 61], pickupMidi: 43 },
      { name: 'Dm9', bassMidi: 38, voicing: [52, 53, 57, 60], pickupMidi: 41 },
      { name: 'Gm9', bassMidi: 43, voicing: [53, 57, 58, 62], pickupMidi: 48 },
    ],
    [
      { name: 'Fmaj7', bassMidi: 41, voicing: [52, 57, 60, 64], pickupMidi: 46 },
      { name: 'Bbm9', bassMidi: 46, voicing: [53, 56, 60, 61], pickupMidi: 45 },
      { name: 'Am9', bassMidi: 45, voicing: [52, 55, 59, 64], pickupMidi: 43 },
      { name: 'Dm9', bassMidi: 38, voicing: [52, 53, 57, 60], pickupMidi: 43 },
    ],
  ],
  // 3: G minor
  [
    [
      { name: 'Gm9', bassMidi: 43, voicing: [53, 57, 58, 62], pickupMidi: 48 },
      { name: 'Cm9', bassMidi: 36, voicing: [51, 55, 58, 62], pickupMidi: 43 },
      { name: 'Ebmaj7', bassMidi: 39, voicing: [50, 55, 58, 62], pickupMidi: 38 },
      { name: 'D7b13', bassMidi: 38, voicing: [51, 54, 57, 60], pickupMidi: 45 },
    ],
    [
      { name: 'Gm9', bassMidi: 43, voicing: [53, 57, 58, 62], pickupMidi: 41 },
      { name: 'F9', bassMidi: 41, voicing: [51, 55, 57, 60], pickupMidi: 39 },
      { name: 'Ebmaj9', bassMidi: 39, voicing: [50, 53, 55, 58], pickupMidi: 38 },
      { name: 'D7alt', bassMidi: 38, voicing: [51, 54, 58, 60], pickupMidi: 45 },
    ],
    [
      { name: 'Cm9', bassMidi: 36, voicing: [51, 55, 58, 62], pickupMidi: 41 },
      { name: 'F13', bassMidi: 41, voicing: [50, 55, 57, 62], pickupMidi: 46 },
      { name: 'Bbmaj9', bassMidi: 46, voicing: [50, 53, 57, 60], pickupMidi: 45 },
      { name: 'Gm9', bassMidi: 43, voicing: [53, 57, 58, 62], pickupMidi: 38 },
    ],
    [
      { name: 'Gm11', bassMidi: 43, voicing: [53, 55, 58, 62], pickupMidi: 45 },
      { name: 'Dm9', bassMidi: 38, voicing: [52, 53, 57, 60], pickupMidi: 39 },
      { name: 'Ebmaj7', bassMidi: 39, voicing: [50, 55, 58, 62], pickupMidi: 45 },
      { name: 'Am7b5', bassMidi: 45, voicing: [51, 55, 57, 60], pickupMidi: 38 },
    ],
  ],
];

// Sparse, meditative pentatonic top-line call-and-response motif shapes
const TOP_LINE_MOTIFS: readonly (readonly { step: number; degree: number; vel: number }[])[] = [
  [
    { step: 6, degree: 4, vel: 0.3 },
    { step: 10, degree: 3, vel: 0.25 },
    { step: 14, degree: 2, vel: 0.27 },
  ],
  [
    { step: 4, degree: 2, vel: 0.29 },
    { step: 8, degree: 3, vel: 0.26 },
    { step: 11, degree: 4, vel: 0.23 },
  ],
  [
    { step: 8, degree: 1, vel: 0.27 },
    { step: 12, degree: 2, vel: 0.24 },
  ],
  [
    { step: 6, degree: 3, vel: 0.28 },
    { step: 9, degree: 2, vel: 0.23 },
    { step: 14, degree: 0, vel: 0.26 },
  ],
  [
    { step: 5, degree: 0, vel: 0.26 },
    { step: 8, degree: 2, vel: 0.28 },
    { step: 12, degree: 3, vel: 0.24 },
  ],
];

/**
 * Pure-browser warm procedural + micro-sampled Lo-Fi engine (v2.1).
 *
 * - Ultra-smooth, vibrato-free Rhodes electric piano (no wobbly tremolo; subtle < 3 cent analog micro-warmth)
 * - 5 rotating Groove Archetypes (`boom-bap`, `halftime-rim`, `minimal-pulse`, `broken-neosoul`, `beatless-drift`)
 * - 4 distinct Chord Articulation Styles (`rolled-strum`, `syncopated-comp`, `arpeggiated-pulse`, `sparse-sustain`)
 * - 16 jazz voice-led progressions + smooth register voicing shifts every 24–32 bars
 * - Sample-first Rhodes, bass, kalimba & dusty acoustic drums via SampleLoader with seamless synth fallback
 */
export class LofiSynth {
  private readonly ctx: AudioContext;
  private readonly sampleLoader?: SampleLoader;
  private readonly outputNode: GainNode;

  // Instrument buses (ultra-smooth Rhodes: subtle slow stereo chorus + plate reverb, NO wobbly tremolo!)
  private readonly rhodesBus: GainNode;
  private readonly rhodesChorusDelay: DelayNode;
  private readonly rhodesChorusLfo: OscillatorNode;
  private readonly rhodesChorusDepth: GainNode;
  private readonly rhodesChorusWet: GainNode;
  private readonly rhodesReverb: ConvolverNode;
  private readonly rhodesReverbWet: GainNode;

  private readonly bassBus: GainNode;
  private readonly bassWarmFilter: BiquadFilterNode;
  private readonly drumBus: GainNode;
  private readonly drumDustFilter: BiquadFilterNode;

  // Master tape warmth chain: sum -> gentle saturation -> micro-drift tape delay -> warmth LP -> output
  private readonly preTapeBus: GainNode;
  private readonly tapeSaturator: WaveShaperNode;
  private readonly tapeDelay: DelayNode;
  private readonly wowLfo: OscillatorNode;
  private readonly wowDepth: GainNode;
  private readonly warmthFilter: BiquadFilterNode;

  // Pre-generated short noise buffer for synthesized drum fallback
  private readonly drumNoiseBuffer: AudioBuffer;

  private keyIndex = 0;
  private progressionIndex = 0;
  private grooveIndex = 0;
  private articulationIndex = 0;
  private registerLift = false; // Smoothly shifts upper chord voices +1 octave for airy sections
  private bpm = 74;
  private brightness = 0.58;

  // Macro-Director modulation
  private macroOpenness = 0.5;
  private macroDensity = 0.5;

  private started = false;
  private active = false;
  private disposed = false;

  // 16th-note lookahead scheduler state
  private currentStep = 0; // 0..63 (4 bars x 16 steps)
  private nextStepTime = 0;
  private currentBar = 0;
  private barsInSection = 0;
  private sectionTargetBars = 16;
  private totalBarsPlayed = 0;
  private activeMotifIndex = -1;

  private onHarmonyChange?: (info: HarmonyInfo) => void;

  constructor(
    ctx: AudioContext,
    onHarmonyChange?: (info: HarmonyInfo) => void,
    sampleLoader?: SampleLoader
  ) {
    this.ctx = ctx;
    this.onHarmonyChange = onHarmonyChange;
    this.sampleLoader = sampleLoader;

    this.outputNode = ctx.createGain();
    this.outputNode.gain.value = 0;
    this.outputNode.channelCount = 2;
    this.outputNode.channelCountMode = 'explicit';

    // Smooth, pure Rhodes bus: gentle slow stereo width + velvet plate reverb (zero wobbly tremolo)
    this.rhodesBus = ctx.createGain();
    this.rhodesBus.gain.value = 0.72;

    this.rhodesChorusDelay = ctx.createDelay(0.05);
    this.rhodesChorusDelay.delayTime.value = 0.014;

    this.rhodesChorusLfo = ctx.createOscillator();
    this.rhodesChorusLfo.type = 'sine';
    this.rhodesChorusLfo.frequency.value = 0.32;

    this.rhodesChorusDepth = ctx.createGain();
    this.rhodesChorusDepth.gain.value = 0.00075; // Subtle stereo sheen, zero audible vibrato

    this.rhodesChorusWet = ctx.createGain();
    this.rhodesChorusWet.gain.value = 0.2;

    this.rhodesChorusLfo.connect(this.rhodesChorusDepth);
    this.rhodesChorusDepth.connect(this.rhodesChorusDelay.delayTime);

    // Warm studio plate reverb generated in memory
    this.rhodesReverb = ctx.createConvolver();
    this.rhodesReverb.buffer = createReverbImpulseResponse(ctx, 2.0, 2.7, 3600);

    this.rhodesReverbWet = ctx.createGain();
    this.rhodesReverbWet.gain.value = 0.35;

    // Warm Bass bus (low-passed softly so sampled finger bass sits round & warm)
    this.bassBus = ctx.createGain();
    this.bassBus.gain.value = 0.72;

    this.bassWarmFilter = ctx.createBiquadFilter();
    this.bassWarmFilter.type = 'lowpass';
    this.bassWarmFilter.frequency.value = 450;
    this.bassWarmFilter.Q.value = 0.65;

    // Dusty Drum bus
    this.drumBus = ctx.createGain();
    this.drumBus.gain.value = 0.64;

    this.drumDustFilter = ctx.createBiquadFilter();
    this.drumDustFilter.type = 'lowpass';
    this.drumDustFilter.frequency.value = 5200;
    this.drumDustFilter.Q.value = 0.55;

    // Master tape chain: ultra-gentle warmth (< 3 cents slow drift, ZERO pitch wobble/flutter)
    this.preTapeBus = ctx.createGain();
    this.preTapeBus.gain.value = 0.92;

    this.tapeSaturator = ctx.createWaveShaper();
    this.tapeSaturator.curve = createWarmSaturationCurve(1.18);
    this.tapeSaturator.oversample = '2x';

    this.tapeDelay = ctx.createDelay(0.04);
    this.tapeDelay.delayTime.value = 0.008;

    this.wowLfo = ctx.createOscillator();
    this.wowLfo.type = 'sine';
    this.wowLfo.frequency.value = 0.22;

    this.wowDepth = ctx.createGain();
    this.wowDepth.gain.value = 0.00016; // < 2.5 cents silky analog micro-drift

    this.wowLfo.connect(this.wowDepth);
    this.wowDepth.connect(this.tapeDelay.delayTime);

    this.warmthFilter = ctx.createBiquadFilter();
    this.warmthFilter.type = 'lowpass';
    this.warmthFilter.frequency.value = 3200;
    this.warmthFilter.Q.value = 0.62;

    // Wire Rhodes chain -> preTapeBus
    this.rhodesBus.connect(this.preTapeBus);
    this.rhodesBus.connect(this.rhodesChorusDelay);
    this.rhodesChorusDelay.connect(this.rhodesChorusWet);
    this.rhodesChorusWet.connect(this.preTapeBus);
    this.rhodesBus.connect(this.rhodesReverb);
    this.rhodesReverb.connect(this.rhodesReverbWet);
    this.rhodesReverbWet.connect(this.preTapeBus);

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
    const keyDef = getKeyDefinition(this.keyIndex);
    const chord = this.getCurrentChord();
    return {
      rootHz: keyDef.rootHz,
      chordName: chord.name,
    };
  }

  private getCurrentChord(): LofiChord {
    const progs = LOFI_PROGRESSIONS[this.keyIndex];
    const prog = progs[this.progressionIndex % progs.length];
    return prog[this.currentBar % prog.length];
  }

  private getCurrentGroove(): GrooveSpec {
    return GROOVE_SPECS[GROOVE_ORDER[this.grooveIndex % GROOVE_ORDER.length]];
  }

  private getCurrentArticulation(): ArticulationStyle {
    return ARTICULATION_ORDER[this.articulationIndex % ARTICULATION_ORDER.length];
  }

  /**
   * Computes current voicing with optional smooth airy register lift (drop-2 / upper spread)
   * so long sections move naturally between cozy low chords and open airy chords.
   */
  private getVoicingForSection(
    voicing: readonly [number, number, number, number]
  ): readonly [number, number, number, number] {
    if (!this.registerLift) return voicing;
    return [voicing[0], voicing[1], voicing[2] + 12, voicing[3]];
  }

  start(keyIndex: number, bpm: number, brightness: number, mixGain: number): void {
    if (this.disposed) return;

    this.keyIndex = normalizeKeyIndex(keyIndex);
    this.bpm = clamp(bpm, 64, 92);
    this.brightness = clamp(brightness, 0, 1);
    this.active = true;

    const now = this.ctx.currentTime;
    if (!this.started) {
      this.rhodesChorusLfo.start(now);
      this.wowLfo.start(now);
      this.started = true;
    }

    this.applyBrightness(now, 0.05);
    this.currentStep = 0;
    this.currentBar = 0;
    this.barsInSection = 0;
    this.sectionTargetBars = 16;
    this.totalBarsPlayed = 0;
    this.activeMotifIndex = -1;
    this.nextStepTime = now + 0.06;

    smoothParam(this.outputNode.gain, clamp(mixGain, 0, 1), now, 0.08);
    this.notifyHarmony();
  }

  stop(): void {
    if (this.disposed) return;
    this.active = false;
    const now = this.ctx.currentTime;
    smoothParam(this.outputNode.gain, 0, now, 0.05);
  }

  update(keyIndex: number, bpm: number, brightness: number, mixGain: number): void {
    if (this.disposed) return;
    const now = this.ctx.currentTime;
    const nextKey = normalizeKeyIndex(keyIndex);

    this.bpm = clamp(bpm, 64, 92);
    this.brightness = clamp(brightness, 0, 1);

    if (nextKey !== this.keyIndex) {
      this.keyIndex = nextKey;
      this.notifyHarmony();
    }

    this.applyBrightness(now, 0.06);
    if (this.active) {
      smoothParam(this.outputNode.gain, clamp(mixGain, 0, 1), now, 0.07);
    }
  }

  /**
   * Called slowly (~2 Hz) by the engine Macro-Director to evolve filter warmth & motif density.
   */
  setMacroState(openness: number, density: number): void {
    if (this.disposed) return;
    this.macroOpenness = clamp(openness, 0, 1);
    this.macroDensity = clamp(density, 0, 1);
    if (this.started) {
      this.applyBrightness(this.ctx.currentTime, 0.75);
    }
  }

  /**
   * Jumps immediately to a genuinely different Groove Archetype, Chord Articulation Style,
   * and 4-bar chord progression so `New Variation` feels fresh right away.
   */
  nextVariation(): void {
    if (this.disposed) return;
    const progs = LOFI_PROGRESSIONS[this.keyIndex];
    this.progressionIndex = (this.progressionIndex + 1) % progs.length;
    this.grooveIndex = (this.grooveIndex + 1) % GROOVE_ORDER.length;
    this.articulationIndex = (this.articulationIndex + 1) % ARTICULATION_ORDER.length;
    this.registerLift = !this.registerLift;
    this.barsInSection = 0;
    const groove = this.getCurrentGroove();
    this.sectionTargetBars = groove.id === 'beatless-drift' ? 8 : 16;
    this.notifyHarmony();
  }

  private advanceSection(): void {
    const progs = LOFI_PROGRESSIONS[this.keyIndex];

    // Pick a different Groove Archetype (avoid repeating the exact same groove)
    const stepChoices = [1, 2, 3];
    const grooveJump = stepChoices[Math.floor(Math.random() * stepChoices.length)];
    this.grooveIndex = (this.grooveIndex + grooveJump) % GROOVE_ORDER.length;

    // Pick a fresh Chord Articulation Style that complements the groove
    const nextGroove = this.getCurrentGroove();
    if (nextGroove.id === 'beatless-drift') {
      this.articulationIndex = Math.random() < 0.55 ? 3 : 0; // sparse-sustain or rolled-strum
      this.sectionTargetBars = 8 + Math.floor(Math.random() * 5); // 8–12 bar breather
    } else if (nextGroove.id === 'minimal-pulse') {
      this.articulationIndex = Math.random() < 0.5 ? 2 : 1; // arpeggiated-pulse or syncopated-comp
      this.sectionTargetBars = 16 + Math.floor(Math.random() * 9); // 16–24 bars
    } else {
      this.articulationIndex =
        (this.articulationIndex + 1 + Math.floor(Math.random() * 2)) %
        ARTICULATION_ORDER.length;
      this.sectionTargetBars = 16 + Math.floor(Math.random() * 9); // 16–24 bars
    }

    this.progressionIndex = (this.progressionIndex + 1) % progs.length;
    this.barsInSection = 0;

    // Smooth harmonic register shift roughly every 24–32 bars
    if (this.totalBarsPlayed >= 24 && Math.random() < 0.6) {
      this.registerLift = !this.registerLift;
    }
  }

  /**
   * Lookahead 16th-note scheduler invoked every ~25 ms by SchedulerClock.
   * Schedules audio events 120 ms ahead on AudioContext's hardware sample clock.
   */
  tick(isAudible: boolean): void {
    if (this.disposed || !this.active || !this.started) return;

    const now = this.ctx.currentTime;
    const lookaheadSec = 0.12;

    // Guard against huge catch-up bursts after OS sleep/suspend
    if (this.nextStepTime < now - 0.3) {
      this.nextStepTime = now + 0.05;
    }

    while (this.nextStepTime < now + lookaheadSec) {
      const stepInBar = this.currentStep % 16;
      const barIndex = Math.floor(this.currentStep / 16) % 4;

      if (stepInBar === 0) {
        if (this.currentStep !== 0 || this.totalBarsPlayed > 0) {
          this.totalBarsPlayed++;
          this.barsInSection++;
        }

        // Rotate smoothly into a fresh groove/articulation/progression at bar boundaries
        if (barIndex === 0 && this.barsInSection >= this.sectionTargetBars) {
          this.advanceSection();
        }

        const articulation = this.getCurrentArticulation();
        const motifBaseProb =
          articulation === 'sparse-sustain'
            ? 0.52
            : articulation === 'arpeggiated-pulse'
              ? 0.16
              : 0.28;
        const motifProb = clamp(motifBaseProb + (this.macroDensity - 0.5) * 0.26, 0.12, 0.78);
        this.activeMotifIndex =
          Math.random() < motifProb
            ? Math.floor(Math.random() * TOP_LINE_MOTIFS.length)
            : -1;

        if (barIndex !== this.currentBar || this.currentStep === 0) {
          this.currentBar = barIndex;
          this.notifyHarmony();
        }
      }

      if (isAudible) {
        this.scheduleStep(barIndex, stepInBar, this.nextStepTime);
      }

      const sixteenthSec = 60 / this.bpm / 4;
      const swing = this.getCurrentGroove().swingRatio;
      const swingOffset =
        stepInBar % 2 === 0 ? sixteenthSec * swing : sixteenthSec * (2 - swing);
      this.nextStepTime += swingOffset;
      this.currentStep = (this.currentStep + 1) % 64;
    }
  }

  private scheduleStep(barIndex: number, stepInBar: number, stepTime: number): void {
    const progs = LOFI_PROGRESSIONS[this.keyIndex];
    const prog = progs[this.progressionIndex % progs.length];
    const chord = prog[barIndex % prog.length];
    const voicing = this.getVoicingForSection(chord.voicing);
    const groove = this.getCurrentGroove();
    const articulation = this.getCurrentArticulation();
    const keyDef = getKeyDefinition(this.keyIndex);

    const sixteenthSec = 60 / this.bpm / 4;
    // Gentle 8-bar dynamic velocity breathing (+/- 9%) for human organic flow
    const dynBreath =
      1 + 0.09 * Math.sin(((this.totalBarsPlayed + stepInBar / 16) / 8) * Math.PI * 2);

    // 1. Varied Rhodes / Kalimba Chord Articulation Styles
    this.scheduleChordArticulation(
      articulation,
      voicing,
      barIndex,
      stepInBar,
      stepTime,
      sixteenthSec,
      dynBreath
    );

    // 2. Sparse, meditative Rhodes or Kalimba top-line call-and-response phrases
    if (this.activeMotifIndex >= 0) {
      const motif = TOP_LINE_MOTIFS[this.activeMotifIndex];
      for (const note of motif) {
        if (note.step === stepInBar) {
          const semitone = keyDef.pentatonic[note.degree % keyDef.pentatonic.length];
          const motifMidi = keyDef.rootMidi + 12 + semitone;
          const micro = (Math.random() - 0.5) * 0.011;
          const pan = 0.14 + (Math.random() - 0.5) * 0.22;
          const t = Math.max(this.ctx.currentTime, stepTime + micro);

          if (
            this.sampleLoader?.hasInstrument('shimmer') &&
            Math.random() < groove.kalimbaAccentProb
          ) {
            this.triggerKalimbaSparkle(
              motifMidi,
              t,
              sixteenthSec * 6,
              note.vel * 0.72 * dynBreath,
              pan
            );
          } else {
            this.triggerRhodesNote(
              motifMidi,
              t,
              sixteenthSec * 5.8,
              note.vel * (0.86 + Math.random() * 0.2) * dynBreath,
              pan
            );
          }
        }
      }
    }

    // 3. Warm Round Bass following chord root (varies rhythm gently by groove archetype)
    if (stepInBar === 0) {
      const bassDur =
        groove.id === 'beatless-drift' ? sixteenthSec * 14 : sixteenthSec * 10.5;
      this.triggerBass(chord.bassMidi, stepTime, bassDur, 0.82 * dynBreath);
    } else if (
      groove.id !== 'beatless-drift' &&
      ((groove.id === 'minimal-pulse' && stepInBar === 8) ||
        (groove.id !== 'minimal-pulse' && stepInBar === 10 && Math.random() < 0.55))
    ) {
      this.triggerBass(chord.bassMidi, stepTime, sixteenthSec * 3.4, 0.52 * dynBreath);
    } else if (stepInBar === 14 && (groove.id !== 'beatless-drift' || Math.random() < 0.45)) {
      this.triggerBass(chord.pickupMidi, stepTime, sixteenthSec * 2.2, 0.48 * dynBreath);
    }

    // 4. Groove-Specific Dusty Acoustic Drums
    const kickVel = groove.kick[stepInBar];
    if (kickVel > 0) {
      const micro = (Math.random() - 0.5) * 0.006;
      const vel = clamp(kickVel * (0.9 + Math.random() * 0.14) * dynBreath, 0.1, 1);
      this.triggerKick(
        Math.max(this.ctx.currentTime, stepTime + micro),
        vel,
        groove.kickSoftnessHz
      );
    }

    const snareVel = groove.snare[stepInBar];
    if (snareVel > 0) {
      // J-Dilla lazy snare pocket: laid back +10 to +16 ms
      const lazyLag = snareVel > 0.5 ? 0.01 + Math.random() * 0.006 : 0.005;
      const vel = clamp(snareVel * (0.88 + Math.random() * 0.16) * dynBreath, 0.1, 1);
      this.triggerSnare(stepTime + lazyLag, vel);
    }

    const rimVel = groove.rim[stepInBar];
    if (rimVel > 0) {
      const lazyLag = 0.007 + Math.random() * 0.006;
      const vel = clamp(rimVel * (0.88 + Math.random() * 0.18) * dynBreath, 0.08, 1);
      this.triggerRim(stepTime + lazyLag, vel);
    }

    const hatVel = groove.hat[stepInBar];
    if (hatVel > 0) {
      const micro = (Math.random() - 0.35) * 0.008;
      const vel = clamp(hatVel * (0.82 + Math.random() * 0.24) * dynBreath, 0.06, 1);
      this.triggerClosedHat(Math.max(this.ctx.currentTime, stepTime + micro), vel);
    }

    const openHatVel = groove.openHat[stepInBar];
    if (openHatVel > 0 && Math.random() < 0.7) {
      const micro = (Math.random() - 0.35) * 0.008;
      this.triggerOpenHat(
        Math.max(this.ctx.currentTime, stepTime + micro),
        clamp(openHatVel * (0.85 + Math.random() * 0.2) * dynBreath, 0.06, 1)
      );
    }
  }

  private scheduleChordArticulation(
    style: ArticulationStyle,
    voicing: readonly [number, number, number, number],
    barIndex: number,
    stepInBar: number,
    stepTime: number,
    sixteenthSec: number,
    dynBreath: number
  ): void {
    switch (style) {
      case 'rolled-strum': {
        // Human-hand rolled chord (28–52 ms stagger per note, occasional downward gentle roll on bar 3)
        if (stepInBar === 0) {
          const reverse = barIndex === 3 && Math.random() < 0.45;
          this.triggerRhodesChord(
            voicing,
            stepTime,
            sixteenthSec * 14.5,
            0.72 * dynBreath,
            0.032,
            reverse
          );
        } else if (stepInBar === 11 && Math.random() < 0.45) {
          // Soft upper dyad echo (right-hand natural stereo spread)
          this.triggerRhodesNote(voicing[2], stepTime, sixteenthSec * 4.5, 0.34 * dynBreath, 0.09);
          this.triggerRhodesNote(
            voicing[3],
            stepTime + 0.024,
            sixteenthSec * 4.5,
            0.3 * dynBreath,
            0.18
          );
        }
        break;
      }

      case 'syncopated-comp': {
        // Classic jazz comping: beat-1 chord + anticipated syncopated push on step 6 or step 10
        if (stepInBar === 0) {
          this.triggerRhodesChord(
            voicing,
            stepTime,
            sixteenthSec * 6.5,
            0.72 * dynBreath,
            0.014,
            false
          );
        } else if (stepInBar === 6 && Math.random() < 0.62) {
          this.triggerRhodesChord(
            voicing,
            stepTime,
            sixteenthSec * 4.2,
            0.42 * dynBreath,
            0.012,
            false
          );
        } else if (stepInBar === 10 && Math.random() < 0.72) {
          this.triggerRhodesChord(
            voicing,
            stepTime,
            sixteenthSec * 5.8,
            0.48 * dynBreath,
            0.016,
            false
          );
        }
        break;
      }

      case 'arpeggiated-pulse': {
        // Broken-chord arpeggiated Rhodes + soft kalimba pulse across the bar (zero block-chord monotony!)
        const arpSteps: readonly number[] = [0, 3, 6, 8, 11, 14];
        const idx = arpSteps.indexOf(stepInBar);
        if (idx >= 0) {
          // Anchor warm lower dyad softly on beat 1 (left-hand spread -0.16 / -0.05)
          if (stepInBar === 0) {
            this.triggerRhodesNote(voicing[0], stepTime, sixteenthSec * 11, 0.56 * dynBreath, -0.16);
            this.triggerRhodesNote(
              voicing[1],
              stepTime + 0.018,
              sixteenthSec * 10,
              0.48 * dynBreath,
              -0.05
            );
          } else {
            const voiceOrder = [0, 2, 1, 3, 2, 3];
            const midi = voicing[voiceOrder[idx]];
            const pan = -0.16 + (idx / 5) * 0.34;
            const vel = (idx === 3 ? 0.52 : 0.38) * dynBreath;
            const micro = (Math.random() - 0.5) * 0.008;
            const t = Math.max(this.ctx.currentTime, stepTime + micro);

            if (
              idx >= 3 &&
              this.sampleLoader?.hasInstrument('shimmer') &&
              Math.random() < 0.45
            ) {
              this.triggerKalimbaSparkle(midi + 12, t, sixteenthSec * 5.5, vel * 0.62, pan);
            } else {
              this.triggerRhodesNote(midi, t, sixteenthSec * 6.2, vel, pan);
            }
          }
        }
        break;
      }

      case 'sparse-sustain': {
        // Lush whole-bar warm sustained voicing, leaving spacious room for top-line phrases & bass
        if (stepInBar === 0) {
          this.triggerRhodesChord(
            voicing,
            stepTime,
            sixteenthSec * 16.5,
            0.66 * dynBreath,
            0.024,
            false
          );
        }
        break;
      }
    }
  }

  private triggerRhodesChord(
    voicing: readonly [number, number, number, number],
    startTime: number,
    durationSec: number,
    baseVelocity: number,
    rollStepSec: number,
    reverse: boolean
  ): void {
    // Natural acoustic keyboard hand-spread: lower left-hand tones -0.16, upper extensions +0.18
    const pans = [-0.16, -0.05, 0.07, 0.18];
    for (let i = 0; i < voicing.length; i++) {
      const idx = reverse ? voicing.length - 1 - i : i;
      const rollOffset = i * (rollStepSec + Math.random() * 0.009);
      const vel = clamp(baseVelocity * (0.86 + Math.random() * 0.18), 0.08, 1);
      this.triggerRhodesNote(
        voicing[idx],
        startTime + rollOffset,
        durationSec,
        vel,
        pans[idx]
      );
    }
  }

  private triggerKalimbaSparkle(
    midi: number,
    startTime: number,
    durationSec: number,
    velocity: number,
    pan: number
  ): void {
    if (!this.sampleLoader?.hasInstrument('shimmer')) return;
    const panner = this.ctx.createStereoPanner();
    panner.pan.setValueAtTime(pan, startTime);
    panner.connect(this.rhodesBus);

    const played = this.sampleLoader.playNote(
      'shimmer',
      midi,
      startTime,
      0.11 * velocity,
      durationSec,
      panner,
      (Math.random() - 0.5) * 4
    );
    if (played) {
      setTimeout(() => {
        panner.disconnect();
      }, (durationSec + 1.1) * 1000);
    } else {
      panner.disconnect();
    }
  }

  private triggerRhodesNote(
    midi: number,
    startTime: number,
    durationSec: number,
    velocity: number,
    pan: number
  ): void {
    // 1. Sample-first real FluidR3 Rhodes electric piano
    if (this.sampleLoader?.hasInstrument('rhodes')) {
      const panner = this.ctx.createStereoPanner();
      panner.pan.setValueAtTime(pan, startTime);
      panner.connect(this.rhodesBus);

      const detuneCents = (Math.random() - 0.5) * 3.2;
      const played = this.sampleLoader.playNote(
        'rhodes',
        midi,
        startTime,
        0.16 * velocity,
        durationSec,
        panner,
        detuneCents
      );
      if (played) {
        setTimeout(() => {
          panner.disconnect();
        }, (durationSec + 0.8) * 1000);
        return;
      }
      panner.disconnect();
    }

    // 2. Warm FM/additive Rhodes fallback before sample buffers finish decoding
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

    carrier.onended = () => {
      carrier.disconnect();
      fmMod.disconnect();
      fmIndex.disconnect();
      warmBody.disconnect();
      warmBodyGain.disconnect();
      env.disconnect();
      panner.disconnect();
    };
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
        this.bassBus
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

    subOsc.onended = () => {
      subOsc.disconnect();
      warmOsc.disconnect();
      warmFilter.disconnect();
      warmGain.disconnect();
      env.disconnect();
    };
  }

  private triggerKick(startTime: number, velocity: number, softnessHz: number): void {
    if (this.sampleLoader?.hasDrum('kick')) {
      const rate = 0.96 + Math.random() * 0.05;
      // Soft low-pass filter on sampled kick when in muted minimal-pulse groove
      if (softnessHz < 190) {
        const lp = this.ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.setValueAtTime(softnessHz, startTime);
        lp.connect(this.drumBus);
        if (this.sampleLoader.playDrum('kick', startTime, 0.46 * velocity, lp, rate)) {
          setTimeout(() => lp.disconnect(), 600);
          return;
        }
        lp.disconnect();
      } else if (
        this.sampleLoader.playDrum('kick', startTime, 0.5 * velocity, this.drumBus, rate)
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
    osc.onended = () => {
      osc.disconnect();
      lp.disconnect();
      env.disconnect();
    };
  }

  private triggerSnare(startTime: number, velocity: number): void {
    const rate = 0.94 + Math.random() * 0.07;
    if (this.sampleLoader?.playDrum('snare', startTime, 0.32 * velocity, this.drumBus, rate)) {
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

    noise.onended = () => {
      noise.disconnect();
      bp.disconnect();
      lp.disconnect();
      noiseEnv.disconnect();
      bodyOsc.disconnect();
      bodyEnv.disconnect();
      panner.disconnect();
    };
  }

  private triggerRim(startTime: number, velocity: number): void {
    const rate = 0.95 + Math.random() * 0.09;
    if (this.sampleLoader?.playDrum('rim', startTime, 0.22 * velocity, this.drumBus, rate)) {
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
    osc.onended = () => {
      osc.disconnect();
      env.disconnect();
    };
  }

  private triggerClosedHat(startTime: number, velocity: number): void {
    const rate = 0.96 + Math.random() * 0.08;
    if (
      this.sampleLoader?.playDrum(
        'hatClosed',
        startTime,
        0.15 * velocity,
        this.drumBus,
        rate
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
    noise.onended = () => {
      noise.disconnect();
      hp.disconnect();
      lp.disconnect();
      env.disconnect();
      panner.disconnect();
    };
  }

  private triggerOpenHat(startTime: number, velocity: number): void {
    const rate = 0.95 + Math.random() * 0.06;
    if (
      this.sampleLoader?.playDrum(
        'hatOpen',
        startTime,
        0.12 * velocity,
        this.drumBus,
        rate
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
    noise.onended = () => {
      noise.disconnect();
      hp.disconnect();
      env.disconnect();
    };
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
    const cutoff = 950 * Math.pow(6800 / 950, effectiveBright);
    smoothParam(this.warmthFilter.frequency, cutoff, now, tau);
    smoothParam(
      this.drumDustFilter.frequency,
      3600 + effectiveBright * 3400,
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

    if (this.started) {
      try {
        this.rhodesChorusLfo.stop();
        this.wowLfo.stop();
      } catch {
        // ignore
      }
    }

    this.rhodesBus.disconnect();
    this.rhodesChorusDelay.disconnect();
    this.rhodesChorusLfo.disconnect();
    this.rhodesChorusDepth.disconnect();
    this.rhodesChorusWet.disconnect();
    this.rhodesReverb.disconnect();
    this.rhodesReverbWet.disconnect();
    this.bassBus.disconnect();
    this.bassWarmFilter.disconnect();
    this.drumBus.disconnect();
    this.drumDustFilter.disconnect();
    this.preTapeBus.disconnect();
    this.tapeSaturator.disconnect();
    this.tapeDelay.disconnect();
    this.wowLfo.disconnect();
    this.wowDepth.disconnect();
    this.warmthFilter.disconnect();
    this.outputNode.disconnect();
  }
}
