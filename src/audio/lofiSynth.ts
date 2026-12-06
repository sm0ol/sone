import type { LofiGrooveSetting, LofiTimbreSetting } from '../types/audio';
import type { HarmonyInfo } from './ambientSynth';
import type { SampleLoader } from './sampleLoader';
import {
  clamp,
  createModulatedReverbBus,
  createStereoPannerPool,
  createWarmSaturationCurve,
  getKeyDefinition,
  midiToHz,
  normalizeKeyIndex,
  smoothParam,
  type ModulatedReverbBus,
  type StereoPannerPool,
} from './utils';

interface LofiChord {
  name: string;
  /** Bass root MIDI (octave 2, ~36–47) */
  bassMidi: number;
  /** 4-note smooth jazz voice-led chord voicing */
  voicing: readonly [number, number, number, number];
  /** Optional passing bass note MIDI for beat 4 pickup */
  pickupMidi: number;
}

type KeyTimbreMode = 'felt-piano' | 'layered-keys' | 'dusty-rhodes';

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
  swingRatio: number;
  kick: readonly number[];
  snare: readonly number[];
  rim: readonly number[];
  hat: readonly number[];
  openHat: readonly number[];
  kickSoftnessHz: number;
  kalimbaAccentProb: number;
}

interface LeadNoteEvent {
  /** 16th-note step inside a 2-bar (32-step) phrase (0..31) */
  step: number;
  /** Scale degree in key's 7-note diatonic scale (0..10, wraps octaves cleanly) */
  degree: number;
  /** Hold length in 16th notes (e.g. 3 = dotted 8th, 6 = dotted quarter, 8 = half note) */
  durSteps: number;
  /** Relative phrasing velocity (0..1) */
  vel: number;
  /** Optional expressive grace note 1 scale step below (~32ms before main note) */
  grace?: boolean;
}

const TIMBRE_ORDER: readonly KeyTimbreMode[] = [
  'felt-piano',
  'layered-keys',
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

const GROOVE_SPECS: Record<GrooveArchetype, GrooveSpec> = {
  // 1. Classic warm dusty LoFi Girl boom-bap pocket
  'boom-bap': {
    id: 'boom-bap',
    swingRatio: 1.14,
    kick: [0.92, 0, 0, 0, 0, 0, 0, 0.5, 0, 0, 0.8, 0, 0, 0, 0.32, 0],
    snare: [0, 0, 0, 0, 0.78, 0, 0, 0, 0, 0, 0, 0, 0.82, 0, 0, 0.2],
    rim: [0, 0, 0, 0, 0, 0, 0, 0.24, 0, 0.18, 0, 0, 0, 0, 0, 0],
    hat: [0.48, 0, 0.28, 0, 0.42, 0, 0.32, 0.16, 0.46, 0, 0.3, 0, 0.42, 0, 0, 0.18],
    openHat: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0.22, 0],
    kickSoftnessHz: 235,
    kalimbaAccentProb: 0.22,
  },
  // 2. Spacious half-time pocket: wooden rimshot on beat 3, open air, floating piano/kalimba
  'halftime-rim': {
    id: 'halftime-rim',
    swingRatio: 1.12,
    kick: [0.88, 0, 0, 0, 0, 0, 0.44, 0, 0, 0, 0, 0.38, 0, 0, 0, 0],
    snare: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    rim: [0, 0, 0, 0, 0, 0, 0, 0, 0.7, 0, 0, 0, 0, 0, 0.24, 0],
    hat: [0.34, 0, 0, 0.2, 0.3, 0, 0.24, 0, 0.38, 0, 0.2, 0, 0.28, 0, 0, 0.16],
    openHat: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0.26, 0],
    kickSoftnessHz: 210,
    kalimbaAccentProb: 0.65,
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
    kalimbaAccentProb: 0.35,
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
    kalimbaAccentProb: 0.32,
  },
  // 5. Beatless drift: drums drop out completely for 8–12 bars of floating piano/Rhodes + bass
  'beatless-drift': {
    id: 'beatless-drift',
    swingRatio: 1.08,
    kick: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    snare: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    rim: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    hat: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    openHat: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    kickSoftnessHz: 180,
    kalimbaAccentProb: 0.72,
  },
};

/**
 * 20 emotional LoFi Girl & Neo-Soul jazz 4-bar progressions (5 per key across Cm, Dm, Fmaj, Gm)
 * featuring nostalgic minor arcs (i9->bVImaj7->bIIImaj7->bVII6, iv9->bVII13->bIIImaj9->i9,
 * i(add9)->bVII6->bVImaj7->V7b9, iiø7->V7#9->im9->bVI9) with smooth voice-leading.
 */
const LOFI_PROGRESSIONS: readonly (readonly (readonly LofiChord[])[])[] = [
  // 0: C minor (5 progressions)
  [
    // Classic LoFi Girl melancholic i9 -> bVImaj7 -> bIIImaj7 -> bVII6
    [
      { name: 'Cm9', bassMidi: 36, voicing: [51, 55, 58, 62], pickupMidi: 43 },
      { name: 'Abmaj7', bassMidi: 44, voicing: [51, 55, 56, 60], pickupMidi: 43 },
      { name: 'Ebmaj7', bassMidi: 39, voicing: [50, 55, 58, 62], pickupMidi: 41 },
      { name: 'Bb6', bassMidi: 46, voicing: [50, 55, 58, 60], pickupMidi: 43 },
    ],
    // Rainy window iv9 -> bVII13 -> bIIImaj9 -> i9
    [
      { name: 'Fm9', bassMidi: 41, voicing: [51, 55, 56, 60], pickupMidi: 46 },
      { name: 'Bb13', bassMidi: 46, voicing: [50, 53, 56, 60], pickupMidi: 43 },
      { name: 'Ebmaj9', bassMidi: 39, voicing: [50, 53, 55, 62], pickupMidi: 38 },
      { name: 'Cm9', bassMidi: 36, voicing: [51, 55, 58, 62], pickupMidi: 43 },
    ],
    // Emotional descent i(add9) -> bVII6 -> bVImaj7 -> V7b9
    [
      { name: 'Cm(add9)', bassMidi: 36, voicing: [51, 55, 60, 62], pickupMidi: 48 },
      { name: 'Bb6', bassMidi: 46, voicing: [50, 55, 58, 62], pickupMidi: 44 },
      { name: 'Abmaj7', bassMidi: 44, voicing: [51, 55, 56, 60], pickupMidi: 43 },
      { name: 'G7b9', bassMidi: 43, voicing: [50, 53, 56, 59], pickupMidi: 41 },
    ],
    // Midnight jazz iiø7 -> V7#9 -> im9 -> bVI9
    [
      { name: 'Dm7b5', bassMidi: 38, voicing: [50, 53, 56, 60], pickupMidi: 43 },
      { name: 'G7#9', bassMidi: 43, voicing: [50, 53, 59, 63], pickupMidi: 41 },
      { name: 'Cm9', bassMidi: 36, voicing: [51, 55, 58, 62], pickupMidi: 43 },
      { name: 'Abmaj9', bassMidi: 44, voicing: [51, 55, 58, 60], pickupMidi: 43 },
    ],
    // Warm Fm-rooted melancholic study arc (relative subdominant minor feel!)
    [
      { name: 'Fm9', bassMidi: 41, voicing: [51, 55, 56, 60], pickupMidi: 44 },
      { name: 'Dbmaj7', bassMidi: 37, voicing: [49, 53, 56, 60], pickupMidi: 41 },
      { name: 'Abmaj7', bassMidi: 44, voicing: [51, 55, 56, 60], pickupMidi: 43 },
      { name: 'Cm9', bassMidi: 36, voicing: [51, 55, 58, 62], pickupMidi: 43 },
    ],
  ],
  // 1: D minor (5 progressions)
  [
    // Classic LoFi Girl melancholic i9 -> bVImaj7 -> bIIImaj7 -> bVII6
    [
      { name: 'Dm9', bassMidi: 38, voicing: [53, 57, 60, 64], pickupMidi: 45 },
      { name: 'Bbmaj7', bassMidi: 46, voicing: [53, 57, 58, 62], pickupMidi: 45 },
      { name: 'Fmaj7', bassMidi: 41, voicing: [52, 57, 60, 64], pickupMidi: 43 },
      { name: 'C6', bassMidi: 36, voicing: [52, 57, 60, 62], pickupMidi: 45 },
    ],
    // Emotional descent i(add9) -> bVII6 -> bVImaj7 -> V7b9
    [
      { name: 'Dm(add9)', bassMidi: 38, voicing: [53, 57, 62, 64], pickupMidi: 48 },
      { name: 'C6', bassMidi: 36, voicing: [52, 57, 60, 64], pickupMidi: 46 },
      { name: 'Bbmaj7', bassMidi: 46, voicing: [53, 57, 58, 62], pickupMidi: 45 },
      { name: 'A7b9', bassMidi: 45, voicing: [52, 55, 58, 61], pickupMidi: 43 },
    ],
    // Midnight jazz iiø7 -> V7#9 -> im9 -> bVI9
    [
      { name: 'Em7b5', bassMidi: 40, voicing: [52, 55, 58, 62], pickupMidi: 45 },
      { name: 'A7#9', bassMidi: 45, voicing: [52, 55, 61, 65], pickupMidi: 43 },
      { name: 'Dm9', bassMidi: 38, voicing: [53, 57, 60, 64], pickupMidi: 45 },
      { name: 'Bbmaj9', bassMidi: 46, voicing: [53, 57, 60, 62], pickupMidi: 45 },
    ],
    // Rainy study iv9 -> bVII13 -> bIIImaj9 -> i9
    [
      { name: 'Gm9', bassMidi: 43, voicing: [53, 57, 58, 62], pickupMidi: 48 },
      { name: 'C13', bassMidi: 36, voicing: [52, 55, 58, 62], pickupMidi: 41 },
      { name: 'Fmaj9', bassMidi: 41, voicing: [52, 55, 57, 60], pickupMidi: 40 },
      { name: 'Dm9', bassMidi: 38, voicing: [52, 53, 57, 60], pickupMidi: 45 },
    ],
    // Golden jazz ii9 -> V13 -> Imaj9 -> VI7alt
    [
      { name: 'Dm9', bassMidi: 38, voicing: [52, 53, 57, 60], pickupMidi: 45 },
      { name: 'G13', bassMidi: 43, voicing: [52, 53, 57, 59], pickupMidi: 41 },
      { name: 'Cmaj9', bassMidi: 36, voicing: [50, 52, 55, 59], pickupMidi: 43 },
      { name: 'A7alt', bassMidi: 45, voicing: [49, 53, 55, 60], pickupMidi: 43 },
    ],
  ],
  // 2: F major / D minor nostalgic (5 progressions)
  [
    // Bittersweet vi9 -> IVmaj7 -> Imaj9 -> V6
    [
      { name: 'Dm9', bassMidi: 38, voicing: [52, 53, 57, 60], pickupMidi: 45 },
      { name: 'Bbmaj7', bassMidi: 46, voicing: [53, 57, 58, 62], pickupMidi: 45 },
      { name: 'Fmaj9', bassMidi: 41, voicing: [52, 55, 57, 60], pickupMidi: 43 },
      { name: 'C6/9', bassMidi: 36, voicing: [52, 55, 57, 62], pickupMidi: 43 },
    ],
    // Classic Warm I-vi-ii-V
    [
      { name: 'Fmaj9', bassMidi: 41, voicing: [52, 55, 57, 60], pickupMidi: 45 },
      { name: 'Dm9', bassMidi: 38, voicing: [52, 53, 57, 60], pickupMidi: 43 },
      { name: 'Gm9', bassMidi: 43, voicing: [53, 57, 58, 62], pickupMidi: 48 },
      { name: 'C13', bassMidi: 36, voicing: [52, 55, 58, 62], pickupMidi: 43 },
    ],
    // Cozy Café Imaj7 -> iv9 (borrowed minor!) -> iii7 -> vi9
    [
      { name: 'Fmaj7', bassMidi: 41, voicing: [52, 57, 60, 64], pickupMidi: 46 },
      { name: 'Bbm9', bassMidi: 46, voicing: [53, 56, 60, 61], pickupMidi: 45 },
      { name: 'Am9', bassMidi: 45, voicing: [52, 55, 59, 64], pickupMidi: 43 },
      { name: 'Dm9', bassMidi: 38, voicing: [52, 53, 57, 60], pickupMidi: 43 },
    ],
    // Sunlit IVmaj9 -> iii7 -> ii9 -> V9sus4
    [
      { name: 'Bbmaj9', bassMidi: 46, voicing: [53, 57, 60, 62], pickupMidi: 45 },
      { name: 'Am7', bassMidi: 45, voicing: [52, 55, 60, 64], pickupMidi: 43 },
      { name: 'Gm9', bassMidi: 43, voicing: [53, 57, 58, 62], pickupMidi: 48 },
      { name: 'C9sus4', bassMidi: 36, voicing: [53, 55, 58, 62], pickupMidi: 43 },
    ],
    // Secondary dominant melancholic Fmaj9 -> A7b13 -> Dm9 -> Gm9
    [
      { name: 'Fmaj9', bassMidi: 41, voicing: [52, 55, 57, 60], pickupMidi: 45 },
      { name: 'A7b13', bassMidi: 45, voicing: [52, 55, 58, 61], pickupMidi: 43 },
      { name: 'Dm9', bassMidi: 38, voicing: [52, 53, 57, 60], pickupMidi: 41 },
      { name: 'Gm9', bassMidi: 43, voicing: [53, 57, 58, 62], pickupMidi: 48 },
    ],
  ],
  // 3: G minor (5 progressions)
  [
    // Classic LoFi Girl melancholic i9 -> bVImaj7 -> bIIImaj7 -> bVII6
    [
      { name: 'Gm9', bassMidi: 43, voicing: [53, 57, 58, 62], pickupMidi: 46 },
      { name: 'Ebmaj7', bassMidi: 39, voicing: [50, 55, 58, 62], pickupMidi: 38 },
      { name: 'Bbmaj7', bassMidi: 46, voicing: [50, 53, 57, 62], pickupMidi: 45 },
      { name: 'F6', bassMidi: 41, voicing: [50, 53, 57, 60], pickupMidi: 43 },
    ],
    // Emotional descent i(add9) -> bVII6 -> bVImaj7 -> V7b9
    [
      { name: 'Gm(add9)', bassMidi: 43, voicing: [55, 57, 58, 62], pickupMidi: 45 },
      { name: 'F6', bassMidi: 41, voicing: [53, 57, 60, 62], pickupMidi: 39 },
      { name: 'Ebmaj7', bassMidi: 39, voicing: [50, 55, 58, 62], pickupMidi: 38 },
      { name: 'D7b9', bassMidi: 38, voicing: [51, 54, 57, 60], pickupMidi: 45 },
    ],
    // Midnight jazz iiø7 -> V7#9 -> im9 -> bVI9
    [
      { name: 'Am7b5', bassMidi: 45, voicing: [51, 55, 57, 60], pickupMidi: 38 },
      { name: 'D7#9', bassMidi: 38, voicing: [51, 54, 58, 60], pickupMidi: 41 },
      { name: 'Gm9', bassMidi: 43, voicing: [53, 57, 58, 62], pickupMidi: 46 },
      { name: 'Ebmaj9', bassMidi: 39, voicing: [50, 53, 55, 58], pickupMidi: 38 },
    ],
    // Rainy window iv9 -> bVII13 -> bIIImaj9 -> i9
    [
      { name: 'Cm9', bassMidi: 36, voicing: [51, 55, 58, 62], pickupMidi: 41 },
      { name: 'F13', bassMidi: 41, voicing: [50, 55, 57, 62], pickupMidi: 46 },
      { name: 'Bbmaj9', bassMidi: 46, voicing: [50, 53, 57, 60], pickupMidi: 45 },
      { name: 'Gm9', bassMidi: 43, voicing: [53, 57, 58, 62], pickupMidi: 38 },
    ],
    // Deep Velvet i9 -> iv9 -> bVImaj7 -> V7b13
    [
      { name: 'Gm9', bassMidi: 43, voicing: [53, 57, 58, 62], pickupMidi: 48 },
      { name: 'Cm9', bassMidi: 36, voicing: [51, 55, 58, 62], pickupMidi: 43 },
      { name: 'Ebmaj7', bassMidi: 39, voicing: [50, 55, 58, 62], pickupMidi: 38 },
      { name: 'D7b13', bassMidi: 38, voicing: [51, 54, 57, 60], pickupMidi: 45 },
    ],
  ],
];

/**
 * 6 lyrical 2-bar (32-step) right-hand Lo-Fi piano melody phrases.
 * Evocative, human-phrased (grace notes, 8th & dotted-quarter sighs, generous breath rests) —
 * study-friendly and nostalgic, never busy or frantic.
 */
const LYRICAL_LEAD_PHRASES: readonly (readonly LeadNoteEvent[])[] = [
  // 1. Wistful rising sigh with grace-note bloom & long dotted-quarter resolution
  [
    { step: 6, degree: 4, durSteps: 3, vel: 0.42 },
    { step: 10, degree: 5, durSteps: 4, vel: 0.48, grace: true },
    { step: 14, degree: 4, durSteps: 6, vel: 0.44 },
    { step: 22, degree: 2, durSteps: 8, vel: 0.36 },
  ],
  // 2. Late-night rainy descent (singable stepwise motif with gentle breath)
  [
    { step: 4, degree: 7, durSteps: 4, vel: 0.45, grace: true },
    { step: 8, degree: 6, durSteps: 2, vel: 0.38 },
    { step: 10, degree: 4, durSteps: 6, vel: 0.44 },
    { step: 20, degree: 3, durSteps: 3, vel: 0.36 },
    { step: 24, degree: 2, durSteps: 8, vel: 0.34 },
  ],
  // 3. Minimalist LoFi Girl 4-note hook (wide open air)
  [
    { step: 8, degree: 2, durSteps: 3, vel: 0.4 },
    { step: 12, degree: 4, durSteps: 6, vel: 0.46, grace: true },
    { step: 22, degree: 3, durSteps: 2, vel: 0.36 },
    { step: 24, degree: 0, durSteps: 8, vel: 0.38 },
  ],
  // 4. Tender question-and-answer arch across 2 bars
  [
    { step: 2, degree: 4, durSteps: 4, vel: 0.4 },
    { step: 6, degree: 2, durSteps: 6, vel: 0.36 },
    { step: 18, degree: 3, durSteps: 2, vel: 0.38 },
    { step: 20, degree: 4, durSteps: 4, vel: 0.46, grace: true },
    { step: 24, degree: 6, durSteps: 7, vel: 0.4 },
  ],
  // 5. Soulful pentatonic float (dotted-quarter lyrical sustain)
  [
    { step: 6, degree: 2, durSteps: 4, vel: 0.42 },
    { step: 10, degree: 4, durSteps: 2, vel: 0.38 },
    { step: 12, degree: 7, durSteps: 8, vel: 0.48, grace: true },
    { step: 24, degree: 4, durSteps: 7, vel: 0.35 },
  ],
  // 6. Soft nocturnal cadence resolving warmly to the 9th / tonic
  [
    { step: 4, degree: 6, durSteps: 3, vel: 0.4 },
    { step: 8, degree: 4, durSteps: 5, vel: 0.44 },
    { step: 16, degree: 2, durSteps: 4, vel: 0.38, grace: true },
    { step: 22, degree: 1, durSteps: 9, vel: 0.36 },
  ],
];

/**
 * Pure-browser warm LoFi Girl study-stream engine (v2.3).
 *
 * - Sample-first Warm Felt Piano (`'piano'` through cozy low-pass + warm body shelf),
 *   Dusty Rhodes (`'rhodes'`), and Layered Felt Piano + Rhodes alternating across sections
 * - 20 emotional melancholic minor & jazz 4-bar progressions across Cm, Dm, Fmaj, Gm
 * - Expressive 2-bar Right-Hand Lo-Fi Piano Lead Melody generator (grace notes, lyrical sighs, breath rests)
 * - 5 rotating Groove Archetypes + 4 Chord Articulation Styles + 8-bar +/-9% dynamic velocity breathing
 * - Ultra-smooth tape warmth (< 2.5 cents micro-drift, zero vibrato wobble) + seamless synth fallback
 */
export class LofiSynth {
  private readonly ctx: AudioContext;
  private readonly sampleLoader?: SampleLoader;
  private readonly outputNode: GainNode;

  // Felt Piano bus (warm muted upright piano shaping -> preTapeBus + cozy modulated studio reverb)
  private readonly pianoBus: GainNode;
  private readonly pianoPannerPool: StereoPannerPool;
  private readonly pianoWarmBody: BiquadFilterNode;
  private readonly pianoFeltFilter: BiquadFilterNode;

  // Rhodes bus (subtle slow stereo width + modulated plate reverb, zero wobbly tremolo)
  private readonly rhodesBus: GainNode;
  private readonly rhodesPannerPool: StereoPannerPool;
  private readonly rhodesChorusDelay: DelayNode;
  private readonly rhodesChorusLfo: OscillatorNode;
  private readonly rhodesChorusDepth: GainNode;
  private readonly rhodesChorusWet: GainNode;
  private readonly rhodesReverbBus: ModulatedReverbBus;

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
  private timbreIndex = 0; // Starts on warm 'felt-piano'
  private registerLift = false;
  private bpm = 74;
  private brightness = 0.58;

  // User Lab tuning controls
  private drumsEnabled = true;
  private lofiGrooveSetting: LofiGrooveSetting = 'auto';
  private lofiTimbreSetting: LofiTimbreSetting = 'auto';
  private melodyEnabled = true;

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

  // 2-bar lyrical right-hand melody state (leaves calm breath bars between phrases)
  private activePhraseIndex = -1;
  private phraseAnchorBar = 0; // 0 or 2 (2-bar window inside 4-bar loop)
  private phraseRestBarsRemaining = 0;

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

    // 1. Warm Felt Piano chain (cozy muted upright felt timbre)
    this.pianoBus = ctx.createGain();
    this.pianoBus.gain.value = 0.78;
    this.pianoPannerPool = createStereoPannerPool(ctx, this.pianoBus, 0.36, 9);

    this.pianoWarmBody = ctx.createBiquadFilter();
    this.pianoWarmBody.type = 'peaking';
    this.pianoWarmBody.frequency.value = 320;
    this.pianoWarmBody.Q.value = 0.8;
    this.pianoWarmBody.gain.value = 2.6;

    this.pianoFeltFilter = ctx.createBiquadFilter();
    this.pianoFeltFilter.type = 'lowpass';
    this.pianoFeltFilter.frequency.value = 1750;
    this.pianoFeltFilter.Q.value = 0.55;

    // 2. Smooth Rhodes chain: subtle slow stereo width + shared warm modulated studio plate reverb
    this.rhodesBus = ctx.createGain();
    this.rhodesBus.gain.value = 0.72;
    this.rhodesPannerPool = createStereoPannerPool(ctx, this.rhodesBus, 0.36, 9);

    this.rhodesChorusDelay = ctx.createDelay(0.05);
    this.rhodesChorusDelay.delayTime.value = 0.014;

    this.rhodesChorusLfo = ctx.createOscillator();
    this.rhodesChorusLfo.type = 'sine';
    this.rhodesChorusLfo.frequency.value = 0.32;

    this.rhodesChorusDepth = ctx.createGain();
    this.rhodesChorusDepth.gain.value = 0.00075;

    this.rhodesChorusWet = ctx.createGain();
    this.rhodesChorusWet.gain.value = 0.2;

    this.rhodesChorusLfo.connect(this.rhodesChorusDepth);
    this.rhodesChorusDepth.connect(this.rhodesChorusDelay.delayTime);

    // Warm modulated studio plate reverb (240 Hz HPF keeps low-mid bass/piano mud out of tail)
    this.rhodesReverbBus = createModulatedReverbBus(ctx, {
      durationSec: 2.35,
      decay: 2.55,
      lowpassHz: 3800,
      highpassHz: 240,
      initialWet: 0.36,
      modDepthSec: 0.00075,
    });

    // 3. Warm Bass bus
    this.bassBus = ctx.createGain();
    this.bassBus.gain.value = 0.72;

    this.bassWarmFilter = ctx.createBiquadFilter();
    this.bassWarmFilter.type = 'lowpass';
    this.bassWarmFilter.frequency.value = 430;
    this.bassWarmFilter.Q.value = 0.65;

    // 4. Dusty Drum bus
    this.drumBus = ctx.createGain();
    this.drumBus.gain.value = 0.6;

    this.drumDustFilter = ctx.createBiquadFilter();
    this.drumDustFilter.type = 'lowpass';
    this.drumDustFilter.frequency.value = 3600;
    this.drumDustFilter.Q.value = 0.55;

    // 5. Master tape chain (< 2.5 cents silky analog micro-drift, zero vibrato wobble)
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
    this.wowDepth.gain.value = 0.00016;

    this.wowLfo.connect(this.wowDepth);
    this.wowDepth.connect(this.tapeDelay.delayTime);

    this.warmthFilter = ctx.createBiquadFilter();
    this.warmthFilter.type = 'lowpass';
    this.warmthFilter.frequency.value = 3200;
    this.warmthFilter.Q.value = 0.62;

    // Wire Felt Piano chain -> preTapeBus + lush modulated studio reverb
    this.pianoBus.connect(this.pianoWarmBody);
    this.pianoWarmBody.connect(this.pianoFeltFilter);
    this.pianoFeltFilter.connect(this.preTapeBus);
    this.pianoFeltFilter.connect(this.rhodesReverbBus.input);

    // Wire Rhodes chain -> preTapeBus + chorus + modulated reverb
    this.rhodesBus.connect(this.preTapeBus);
    this.rhodesBus.connect(this.rhodesChorusDelay);
    this.rhodesChorusDelay.connect(this.rhodesChorusWet);
    this.rhodesChorusWet.connect(this.preTapeBus);
    this.rhodesBus.connect(this.rhodesReverbBus.input);

    this.rhodesReverbBus.wetGain.connect(this.preTapeBus);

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
    if (this.lofiGrooveSetting !== 'auto') {
      return GROOVE_SPECS[this.lofiGrooveSetting];
    }
    return GROOVE_SPECS[GROOVE_ORDER[this.grooveIndex % GROOVE_ORDER.length]];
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
    // When drums are off, softly lift piano, Rhodes & bass (+1.5 dB / ~1.19x) so drumless Lo-Fi feels lush & full
    const boost = this.drumsEnabled ? 1.0 : 1.19;
    smoothParam(this.pianoBus.gain, 0.78 * boost, now, tau);
    smoothParam(this.rhodesBus.gain, 0.72 * boost, now, tau);
    smoothParam(this.bassBus.gain, 0.72 * (this.drumsEnabled ? 1.0 : 1.14), now, tau);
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

    this.keyIndex = normalizeKeyIndex(keyIndex);
    this.bpm = clamp(bpm, 60, 96);
    this.brightness = clamp(brightness, 0, 1);
    this.drumsEnabled = opts?.drumsEnabled ?? true;
    this.lofiGrooveSetting = opts?.lofiGroove ?? 'auto';
    this.lofiTimbreSetting = opts?.lofiTimbre ?? 'auto';
    this.melodyEnabled = opts?.melodyEnabled ?? true;
    this.active = true;

    const now = this.ctx.currentTime;
    if (!this.started) {
      this.rhodesChorusLfo.start(now);
      this.wowLfo.start(now);
      this.rhodesReverbBus.start(now);
      this.started = true;
    }

    this.applyBrightness(now, 0.05);
    this.applyDrumlessPresence(now, 0.06);
    this.currentStep = 0;
    this.currentBar = 0;
    this.barsInSection = 0;
    this.sectionTargetBars = 16;
    this.totalBarsPlayed = 0;
    this.activePhraseIndex = 0;
    this.phraseAnchorBar = 0;
    this.phraseRestBarsRemaining = 0;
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
      this.notifyHarmony();
    }

    this.applyBrightness(now, 0.06);
    this.applyDrumlessPresence(now, 0.08);
    if (this.active) {
      smoothParam(this.outputNode.gain, clamp(mixGain, 0, 1), now, 0.07);
    }
  }

  setMacroState(openness: number, density: number): void {
    if (this.disposed) return;
    this.macroOpenness = clamp(openness, 0, 1);
    this.macroDensity = clamp(density, 0, 1);
    if (this.started) {
      this.applyBrightness(this.ctx.currentTime, 0.75);
    }
  }

  /**
   * Jumps immediately to a genuinely fresh Keyboard Timbre (Felt Piano / Layered / Rhodes),
   * Groove Archetype, Articulation Style, and Melancholic Jazz Progression.
   */
  nextVariation(): void {
    if (this.disposed) return;
    const progs = LOFI_PROGRESSIONS[this.keyIndex];
    this.progressionIndex = (this.progressionIndex + 1) % progs.length;
    this.grooveIndex = (this.grooveIndex + 1) % GROOVE_ORDER.length;
    this.articulationIndex = (this.articulationIndex + 1) % ARTICULATION_ORDER.length;
    this.timbreIndex = (this.timbreIndex + 1) % TIMBRE_ORDER.length;
    this.registerLift = !this.registerLift;
    this.barsInSection = 0;
    this.phraseRestBarsRemaining = 0;
    this.activePhraseIndex =
      (Math.max(0, this.activePhraseIndex) + 1) % LYRICAL_LEAD_PHRASES.length;
    const groove = this.getCurrentGroove();
    this.sectionTargetBars = groove.id === 'beatless-drift' ? 8 : 16;
    this.notifyHarmony();
  }

  private advanceSection(): void {
    const progs = LOFI_PROGRESSIONS[this.keyIndex];

    const stepChoices = [1, 2, 3];
    const grooveJump = stepChoices[Math.floor(Math.random() * stepChoices.length)];
    this.grooveIndex = (this.grooveIndex + grooveJump) % GROOVE_ORDER.length;
    this.timbreIndex = (this.timbreIndex + 1) % TIMBRE_ORDER.length;

    const nextGroove = this.getCurrentGroove();
    if (nextGroove.id === 'beatless-drift') {
      this.articulationIndex = Math.random() < 0.55 ? 2 : 0; // sparse-sustain or rolled-strum
      this.sectionTargetBars = 8 + Math.floor(Math.random() * 5);
    } else if (nextGroove.id === 'minimal-pulse') {
      this.articulationIndex = Math.random() < 0.5 ? 3 : 1; // arpeggiated-pulse or syncopated-comp
      this.sectionTargetBars = 16 + Math.floor(Math.random() * 9);
    } else {
      this.articulationIndex =
        (this.articulationIndex + 1 + Math.floor(Math.random() * 2)) %
        ARTICULATION_ORDER.length;
      this.sectionTargetBars = 16 + Math.floor(Math.random() * 9);
    }

    this.progressionIndex = (this.progressionIndex + 1) % progs.length;
    this.barsInSection = 0;

    if (this.totalBarsPlayed >= 24 && Math.random() < 0.6) {
      this.registerLift = !this.registerLift;
    }
  }

  /**
   * Lookahead 16th-note scheduler invoked every ~25 ms by SchedulerClock.
   */
  tick(isAudible: boolean): void {
    if (this.disposed || !this.active || !this.started) return;

    const now = this.ctx.currentTime;
    const lookaheadSec = 0.12;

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

        if (barIndex === 0 && this.barsInSection >= this.sectionTargetBars) {
          this.advanceSection();
        }

        // Manage 2-bar lyrical right-hand piano lead phrases with calm 1–2 bar breath rests
        if (barIndex === 0 || barIndex === 2) {
          if (this.phraseRestBarsRemaining > 0) {
            this.phraseRestBarsRemaining--;
            this.activePhraseIndex = -1;
          } else {
            const articulation = this.getCurrentArticulation();
            const baseProb =
              articulation === 'sparse-sustain'
                ? 0.8
                : articulation === 'arpeggiated-pulse'
                  ? 0.42
                  : 0.68;
            const phraseProb = clamp(baseProb + (this.macroDensity - 0.5) * 0.22, 0.3, 0.88);
            if (Math.random() < phraseProb) {
              this.activePhraseIndex = Math.floor(
                Math.random() * LYRICAL_LEAD_PHRASES.length
              );
              this.phraseAnchorBar = barIndex;
              // Always leave 1 calm 2-bar breather after ~60% of phrases so melodies feel human
              this.phraseRestBarsRemaining = Math.random() < 0.62 ? 1 : 0;
            } else {
              this.activePhraseIndex = -1;
            }
          }
        }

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
    const timbre = this.getCurrentTimbre();
    const keyDef = getKeyDefinition(this.keyIndex);

    const sixteenthSec = 60 / this.bpm / 4;
    // Gentle 8-bar dynamic velocity breathing (+/- 9%) for human organic flow
    const dynBreath =
      1 + 0.09 * Math.sin(((this.totalBarsPlayed + stepInBar / 16) / 8) * Math.PI * 2);

    // 1. Warm Felt Piano / Dusty Rhodes / Layered Keys Chord Articulation
    this.scheduleChordArticulation(
      articulation,
      timbre,
      voicing,
      barIndex,
      stepInBar,
      stepTime,
      sixteenthSec,
      dynBreath
    );

    // 2. Expressive Right-Hand Lo-Fi Piano Lead Melody (2-bar lyrical phrases with grace notes)
    if (this.melodyEnabled && this.activePhraseIndex >= 0) {
      const barOffset = barIndex - this.phraseAnchorBar;
      if (barOffset === 0 || barOffset === 1) {
        const stepInPhrase = barOffset * 16 + stepInBar;
        const phrase = LYRICAL_LEAD_PHRASES[this.activePhraseIndex];

        for (const ev of phrase) {
          if (ev.step !== stepInPhrase) continue;

          const scaleLen = keyDef.scale.length;
          const octWrap = Math.floor(ev.degree / scaleLen) * 12;
          const semitone = keyDef.scale[ev.degree % scaleLen];
          // Lyrical upper-middle right-hand piano register (~F4 – G5)
          const leadMidi = keyDef.rootMidi + 12 + octWrap + semitone;
          const micro = (Math.random() - 0.5) * 0.014;
          const t = Math.max(this.ctx.currentTime, stepTime + micro);
          const pan = 0.08 + (Math.random() * 0.14);
          const vel = clamp(ev.vel * (0.9 + Math.random() * 0.16) * dynBreath, 0.12, 0.85);
          const durSec = sixteenthSec * ev.durSteps * 1.15;

          // Optional delicate jazz grace note (~32ms before main note, 1 scale step below)
          if (ev.grace) {
            const graceDeg = Math.max(0, ev.degree - 1);
            const gOct = Math.floor(graceDeg / scaleLen) * 12;
            const gSemi = keyDef.scale[graceDeg % scaleLen];
            const graceMidi = keyDef.rootMidi + 12 + gOct + gSemi;
            const graceTime = Math.max(this.ctx.currentTime, t - 0.034);
            this.triggerLeadVoice(
              timbre,
              groove,
              graceMidi,
              graceTime,
              0.12,
              vel * 0.48,
              pan - 0.03
            );
          }

          this.triggerLeadVoice(timbre, groove, leadMidi, t, durSec, vel, pan);
        }
      }
    }

    // 3. Warm Round Bass following chord root
    const isDrumlessFlow = !this.drumsEnabled || groove.id === 'beatless-drift';
    if (stepInBar === 0) {
      const bassDur = isDrumlessFlow ? sixteenthSec * 14 : sixteenthSec * 10.5;
      this.triggerBass(chord.bassMidi, stepTime, bassDur, 0.82 * dynBreath);
    } else if (
      !isDrumlessFlow &&
      ((groove.id === 'minimal-pulse' && stepInBar === 8) ||
        (groove.id !== 'minimal-pulse' && stepInBar === 10 && Math.random() < 0.55))
    ) {
      this.triggerBass(chord.bassMidi, stepTime, sixteenthSec * 3.4, 0.52 * dynBreath);
    } else if (stepInBar === 14 && (!isDrumlessFlow || Math.random() < 0.45)) {
      this.triggerBass(chord.pickupMidi, stepTime, sixteenthSec * 2.2, 0.48 * dynBreath);
    }

    // 4. Groove-Specific Dusty Acoustic Drums (skipped cleanly when drumsEnabled is false)
    if (!this.drumsEnabled) {
      return;
    }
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

    // Subtle round-robin studio shaker texture on off-beat 16ths in hypnotic/neo-soul pockets
    if (
      (groove.id === 'minimal-pulse' || groove.id === 'broken-neosoul') &&
      stepInBar % 2 === 1 &&
      Math.random() < (groove.id === 'minimal-pulse' ? 0.55 : 0.38)
    ) {
      const micro = (Math.random() - 0.4) * 0.009;
      const sVel = clamp((0.2 + Math.random() * 0.16) * dynBreath, 0.06, 0.45);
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
    // Prefer warm Felt Piano for lyrical study-stream melodies; occasionally sprinkle kalimba or Rhodes
    if (
      timbre === 'dusty-rhodes' &&
      this.sampleLoader?.hasInstrument('shimmer') &&
      Math.random() < groove.kalimbaAccentProb * 0.55
    ) {
      this.triggerKalimbaSparkle(midi, startTime, durationSec, velocity * 0.75, pan);
      return;
    }

    if (timbre === 'felt-piano' || timbre === 'layered-keys') {
      this.triggerFeltPianoNote(midi, startTime, durationSec, velocity, pan);
    } else {
      this.triggerRhodesNote(midi, startTime, durationSec, velocity, pan);
    }
  }

  private scheduleChordArticulation(
    style: ArticulationStyle,
    timbre: KeyTimbreMode,
    voicing: readonly [number, number, number, number],
    barIndex: number,
    stepInBar: number,
    stepTime: number,
    sixteenthSec: number,
    dynBreath: number
  ): void {
    // When Melody is disabled, strictly hold calm sustained chord comping on beat 1 only
    // (no arpeggiated single-note runs, no upper-voice fills, no kalimba sparkles)
    if (!this.melodyEnabled) {
      if (stepInBar === 0) {
        this.triggerKeyChord(
          timbre,
          voicing,
          stepTime,
          sixteenthSec * 16.0,
          0.66 * dynBreath,
          0.022,
          false
        );
      }
      return;
    }

    switch (style) {
      case 'rolled-strum': {
        if (stepInBar === 0) {
          const reverse = barIndex === 3 && Math.random() < 0.45;
          this.triggerKeyChord(
            timbre,
            voicing,
            stepTime,
            sixteenthSec * 14.5,
            0.7 * dynBreath,
            0.032,
            reverse
          );
        } else if (stepInBar === 11 && Math.random() < 0.45) {
          this.triggerKeyNote(timbre, voicing[2], stepTime, sixteenthSec * 4.5, 0.32 * dynBreath, 0.09);
          this.triggerKeyNote(
            timbre,
            voicing[3],
            stepTime + 0.024,
            sixteenthSec * 4.5,
            0.28 * dynBreath,
            0.18
          );
        }
        break;
      }

      case 'syncopated-comp': {
        if (stepInBar === 0) {
          this.triggerKeyChord(
            timbre,
            voicing,
            stepTime,
            sixteenthSec * 6.5,
            0.7 * dynBreath,
            0.014,
            false
          );
        } else if (stepInBar === 6 && Math.random() < 0.62) {
          this.triggerKeyChord(
            timbre,
            voicing,
            stepTime,
            sixteenthSec * 4.2,
            0.4 * dynBreath,
            0.012,
            false
          );
        } else if (stepInBar === 10 && Math.random() < 0.72) {
          this.triggerKeyChord(
            timbre,
            voicing,
            stepTime,
            sixteenthSec * 5.8,
            0.46 * dynBreath,
            0.016,
            false
          );
        }
        break;
      }

      case 'arpeggiated-pulse': {
        const arpSteps: readonly number[] = [0, 3, 6, 8, 11, 14];
        const idx = arpSteps.indexOf(stepInBar);
        if (idx >= 0) {
          if (stepInBar === 0) {
            this.triggerKeyNote(timbre, voicing[0], stepTime, sixteenthSec * 11, 0.54 * dynBreath, -0.16);
            this.triggerKeyNote(
              timbre,
              voicing[1],
              stepTime + 0.018,
              sixteenthSec * 10,
              0.46 * dynBreath,
              -0.05
            );
          } else {
            const voiceOrder = [0, 2, 1, 3, 2, 3];
            const midi = voicing[voiceOrder[idx]];
            const pan = -0.16 + (idx / 5) * 0.34;
            const vel = (idx === 3 ? 0.5 : 0.36) * dynBreath;
            const micro = (Math.random() - 0.5) * 0.008;
            const t = Math.max(this.ctx.currentTime, stepTime + micro);

            if (
              idx >= 3 &&
              this.sampleLoader?.hasInstrument('shimmer') &&
              Math.random() < 0.38
            ) {
              this.triggerKalimbaSparkle(midi + 12, t, sixteenthSec * 5.5, vel * 0.6, pan);
            } else {
              this.triggerKeyNote(timbre, midi, t, sixteenthSec * 6.2, vel, pan);
            }
          }
        }
        break;
      }

      case 'sparse-sustain': {
        if (stepInBar === 0) {
          this.triggerKeyChord(
            timbre,
            voicing,
            stepTime,
            sixteenthSec * 16.5,
            0.64 * dynBreath,
            0.024,
            false
          );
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
    // Natural acoustic keyboard hand-spread: lower left-hand tones -0.16, upper extensions +0.18
    const pans = [-0.16, -0.05, 0.07, 0.18];
    for (let i = 0; i < voicing.length; i++) {
      const idx = reverse ? voicing.length - 1 - i : i;
      const rollOffset = i * (rollStepSec + Math.random() * 0.009);
      const vel = clamp(baseVelocity * (0.86 + Math.random() * 0.18), 0.08, 1);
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
    if (timbre === 'felt-piano') {
      this.triggerFeltPianoNote(midi, startTime, durationSec, velocity, pan);
    } else if (timbre === 'layered-keys') {
      // Rich LoFi Girl cozy felt piano cushioned softly by warm dusty Rhodes (-5 dB)
      this.triggerFeltPianoNote(midi, startTime, durationSec, velocity * 0.78, pan);
      this.triggerRhodesNote(midi, startTime + 0.004, durationSec, velocity * 0.44, -pan * 0.7);
    } else {
      this.triggerRhodesNote(midi, startTime, durationSec, velocity, pan);
    }
  }

  /**
   * Warm muted Felt Upright Piano voice using sampled FluidR3 Acoustic Grand Piano routed
   * through `pianoWarmBody` (+2.6 dB @ 320 Hz) and `pianoFeltFilter` (warm felt low-pass).
   */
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
      if (played) {
        return;
      }
    }

    // Graceful fallback to Rhodes sample or warm FM piano before piano samples decode
    this.triggerRhodesNote(midi, startTime, durationSec, velocity, pan);
  }

  private triggerKalimbaSparkle(
    midi: number,
    startTime: number,
    durationSec: number,
    velocity: number,
    pan: number
  ): void {
    if (!this.sampleLoader?.hasInstrument('shimmer')) return;
    this.sampleLoader.playNote(
      'shimmer',
      midi,
      startTime,
      0.1 * velocity,
      durationSec,
      this.rhodesPannerPool.pick(pan),
      (Math.random() - 0.5) * 4,
      velocity * 0.85
    );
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
      if (played) {
        return;
      }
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
      const rate = 0.94 + Math.random() * 0.08;
      // Velocity-mapped kick warmth so ghost kicks sound softly felted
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
    osc.onended = () => {
      osc.disconnect();
      lp.disconnect();
      env.disconnect();
    };
  }

  private triggerSnare(startTime: number, velocity: number): void {
    const rate = 0.92 + Math.random() * 0.1;
    // Soft ghost snares drop warmly to ~2.4 kHz; full hits stay crisp & woody up to ~5.6 kHz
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
    osc.onended = () => {
      osc.disconnect();
      env.disconnect();
    };
  }

  private triggerClosedHat(startTime: number, velocity: number): void {
    const rate = 0.94 + Math.random() * 0.11;
    // Open natural hi-hat air (4.6–8.8 kHz) while keeping ghost hits softly tucked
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
    noise.onended = () => {
      noise.disconnect();
      hp.disconnect();
      lp.disconnect();
      env.disconnect();
      panner.disconnect();
    };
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
    // Warm felt-piano cutoff stays velvety & intimate yet open (1450 Hz dark -> 4400 Hz airy felt)
    const feltCutoff = 1450 * Math.pow(4400 / 1450, effectiveBright);
    smoothParam(this.pianoFeltFilter.frequency, feltCutoff, now, tau);
    smoothParam(
      this.drumDustFilter.frequency,
      3800 + effectiveBright * 3600,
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

    this.pianoPannerPool.dispose();
    this.pianoBus.disconnect();
    this.pianoWarmBody.disconnect();
    this.pianoFeltFilter.disconnect();
    this.rhodesPannerPool.dispose();
    this.rhodesBus.disconnect();
    this.rhodesChorusDelay.disconnect();
    this.rhodesChorusLfo.disconnect();
    this.rhodesChorusDepth.disconnect();
    this.rhodesChorusWet.disconnect();
    this.rhodesReverbBus.dispose();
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
