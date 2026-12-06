import type { AmbientChapterSetting } from '../types/audio';
import type { SampleLoader } from './sampleLoader';
import {
  clamp,
  createReverbImpulseResponse,
  getKeyDefinition,
  midiToHz,
  normalizeKeyIndex,
  smoothParam,
} from './utils';

interface AmbientChord {
  name: string;
  /** Root MIDI in octave 3 */
  rootMidi: number;
  /** 4 chord voice MIDI notes for warm lush spread voicing */
  notes: readonly [number, number, number, number];
}

export type AmbientChapterId =
  | 'warm-analog-cloud'
  | 'fifths-shimmer'
  | 'deep-sub-ocean'
  | 'crystalline-pulse'
  | 'felt-piano';

interface AmbientChapterSpec {
  id: AmbientChapterId;
  /** Filter brightness offset (-0.32..+0.24) */
  brightnessOffset: number;
  /** Peak level of each breathing pad swell */
  padPeakGain: number;
  /** Peak level of each slow sub-drone breath (kept subtle, >= 6 dB quieter than continuous drone) */
  dronePeakGain: number;
  /** Reverb wetness target */
  reverbWet: number;
  /** Filter breathing LFO rate (Hz) */
  filterLfoHz: number;
  /** Probability of using sampled kalimba vs crystalline bell in melodic contours */
  kalimbaRatio: number;
  /** How often floating Rhodes chord petals enter (0..1 per swell cycle) */
  rhodesCloudProb: number;
  /** Base pause between melodic contour phrases (seconds) */
  phraseGapSec: number;
  /** Base spacing between notes inside a melodic contour (seconds) */
  phraseNoteStepSec: number;
  /** Open-air pause between pad exhale and next bloom (seconds) */
  padAirGapSec: number;
  /** Whether to voice open airy fifths/9ths over chord root */
  openFifthsVoicing: boolean;
  /** Whether to play gentle rhythmic stereo arpeggiated droplet motifs */
  crystallineArp: boolean;
}

const AMBIENT_CHAPTERS: readonly AmbientChapterSpec[] = [
  {
    id: 'warm-analog-cloud',
    brightnessOffset: -0.05,
    padPeakGain: 0.52,
    dronePeakGain: 0.08,
    reverbWet: 0.64,
    filterLfoHz: 0.065,
    kalimbaRatio: 0.52,
    rhodesCloudProb: 0.85,
    phraseGapSec: 5.2,
    phraseNoteStepSec: 0.85,
    padAirGapSec: 2.2,
    openFifthsVoicing: false,
    crystallineArp: false,
  },
  {
    id: 'fifths-shimmer',
    brightnessOffset: 0.16,
    padPeakGain: 0.4,
    dronePeakGain: 0.06,
    reverbWet: 0.72,
    filterLfoHz: 0.085,
    kalimbaRatio: 0.82,
    rhodesCloudProb: 0.72,
    phraseGapSec: 3.4,
    phraseNoteStepSec: 0.62,
    padAirGapSec: 2.8,
    openFifthsVoicing: true,
    crystallineArp: false,
  },
  {
    id: 'deep-sub-ocean',
    brightnessOffset: -0.26,
    padPeakGain: 0.56,
    dronePeakGain: 0.115,
    reverbWet: 0.7,
    filterLfoHz: 0.042,
    kalimbaRatio: 0.3,
    rhodesCloudProb: 0.9,
    phraseGapSec: 6.4,
    phraseNoteStepSec: 1.15,
    padAirGapSec: 2.4,
    openFifthsVoicing: false,
    crystallineArp: false,
  },
  {
    id: 'crystalline-pulse',
    brightnessOffset: 0.08,
    padPeakGain: 0.3,
    dronePeakGain: 0.065,
    reverbWet: 0.74,
    filterLfoHz: 0.075,
    kalimbaRatio: 0.62,
    rhodesCloudProb: 0.68,
    phraseGapSec: 2.0,
    phraseNoteStepSec: 0.68,
    padAirGapSec: 3.0,
    openFifthsVoicing: false,
    crystallineArp: true,
  },
  {
    id: 'felt-piano',
    brightnessOffset: -0.16,
    padPeakGain: 0.24,
    dronePeakGain: 0.055,
    reverbWet: 0.72,
    filterLfoHz: 0.048,
    kalimbaRatio: 0.15,
    rhodesCloudProb: 0.96,
    phraseGapSec: 3.1,
    phraseNoteStepSec: 0.92,
    padAirGapSec: 2.6,
    openFifthsVoicing: false,
    crystallineArp: false,
  },
];

// 4 keys (0=Cm, 1=Dm, 2=Fmaj, 3=Gm), each with 3 atmospheric voice-led 4-chord progressions
const AMBIENT_PROGRESSIONS: readonly (readonly (readonly AmbientChord[])[])[] = [
  // 0: C minor
  [
    [
      { name: 'Cm9', rootMidi: 48, notes: [48, 55, 62, 63] },
      { name: 'Abmaj7', rootMidi: 44, notes: [44, 51, 60, 63] },
      { name: 'Fm9', rootMidi: 41, notes: [41, 48, 55, 60] },
      { name: 'Ebmaj7', rootMidi: 51, notes: [51, 55, 58, 62] },
    ],
    [
      { name: 'Cm11', rootMidi: 48, notes: [48, 53, 58, 63] },
      { name: 'Gm7', rootMidi: 43, notes: [43, 50, 58, 62] },
      { name: 'Abmaj9', rootMidi: 44, notes: [44, 51, 58, 60] },
      { name: 'Bb6', rootMidi: 46, notes: [46, 53, 58, 67] },
    ],
    [
      { name: 'Cm9', rootMidi: 48, notes: [48, 55, 58, 62] },
      { name: 'Eb6/9', rootMidi: 51, notes: [51, 55, 60, 62] },
      { name: 'Fm11', rootMidi: 41, notes: [41, 48, 55, 58] },
      { name: 'Gm9', rootMidi: 43, notes: [43, 50, 57, 62] },
    ],
  ],
  // 1: D minor
  [
    [
      { name: 'Dm9', rootMidi: 50, notes: [50, 57, 64, 65] },
      { name: 'Bbmaj7', rootMidi: 46, notes: [46, 53, 62, 65] },
      { name: 'Gm9', rootMidi: 43, notes: [43, 50, 57, 62] },
      { name: 'Fmaj7', rootMidi: 41, notes: [41, 48, 57, 64] },
    ],
    [
      { name: 'Dm11', rootMidi: 50, notes: [50, 55, 60, 65] },
      { name: 'Am7', rootMidi: 45, notes: [45, 52, 60, 64] },
      { name: 'Bbmaj9', rootMidi: 46, notes: [46, 53, 60, 62] },
      { name: 'C6/9', rootMidi: 48, notes: [48, 55, 62, 69] },
    ],
    [
      { name: 'Dm9', rootMidi: 50, notes: [50, 57, 60, 64] },
      { name: 'Fmaj9', rootMidi: 53, notes: [53, 57, 60, 64] },
      { name: 'Gm11', rootMidi: 43, notes: [43, 50, 57, 60] },
      { name: 'Am9', rootMidi: 45, notes: [45, 52, 59, 64] },
    ],
  ],
  // 2: F major
  [
    [
      { name: 'Fmaj9', rootMidi: 53, notes: [53, 60, 64, 67] },
      { name: 'Dm9', rootMidi: 50, notes: [50, 57, 60, 64] },
      { name: 'Bbmaj7', rootMidi: 46, notes: [46, 53, 62, 65] },
      { name: 'C6/9', rootMidi: 48, notes: [48, 55, 62, 64] },
    ],
    [
      { name: 'Fmaj7', rootMidi: 53, notes: [53, 57, 60, 64] },
      { name: 'Am7', rootMidi: 45, notes: [45, 52, 60, 67] },
      { name: 'Gm9', rootMidi: 43, notes: [43, 50, 58, 65] },
      { name: 'C9sus4', rootMidi: 48, notes: [48, 53, 58, 62] },
    ],
    [
      { name: 'Fmaj9', rootMidi: 53, notes: [53, 57, 64, 67] },
      { name: 'Bbmaj9', rootMidi: 46, notes: [46, 53, 60, 62] },
      { name: 'Dm11', rootMidi: 50, notes: [50, 55, 60, 64] },
      { name: 'Cadd9', rootMidi: 48, notes: [48, 55, 62, 64] },
    ],
  ],
  // 3: G minor
  [
    [
      { name: 'Gm9', rootMidi: 55, notes: [55, 62, 65, 69] },
      { name: 'Ebmaj7', rootMidi: 51, notes: [51, 58, 62, 67] },
      { name: 'Cm9', rootMidi: 48, notes: [48, 55, 62, 63] },
      { name: 'Dm7', rootMidi: 50, notes: [50, 57, 60, 65] },
    ],
    [
      { name: 'Gm11', rootMidi: 55, notes: [55, 60, 65, 70] },
      { name: 'F6/9', rootMidi: 53, notes: [53, 60, 62, 67] },
      { name: 'Ebmaj9', rootMidi: 51, notes: [51, 58, 65, 67] },
      { name: 'Cm9', rootMidi: 48, notes: [48, 55, 62, 67] },
    ],
    [
      { name: 'Gm9', rootMidi: 55, notes: [55, 62, 65, 69] },
      { name: 'Bbmaj9', rootMidi: 46, notes: [46, 53, 60, 62] },
      { name: 'Cm11', rootMidi: 48, notes: [48, 53, 58, 63] },
      { name: 'Dm9', rootMidi: 50, notes: [50, 57, 60, 64] },
    ],
  ],
];

interface MelodicContour {
  /** Pentatonic scale degrees (0..4, or 5..6 wraps up an octave) */
  degrees: readonly number[];
  /** Relative step spacing multipliers between notes */
  rhythm: readonly number[];
  /** Relative velocity curve per note */
  dynamics: readonly number[];
}

// 8 meditative Eno/Endel-style 3-to-5 note pentatonic melodic contours (rising arches, soft falls, sighs)
const MELODIC_CONTOURS: readonly MelodicContour[] = [
  { degrees: [0, 2, 4, 3], rhythm: [0, 1.0, 2.2, 3.6], dynamics: [0.78, 0.92, 1.0, 0.72] },
  { degrees: [4, 3, 2, 0], rhythm: [0, 0.9, 2.0, 3.4], dynamics: [0.95, 0.84, 0.72, 0.65] },
  { degrees: [2, 4, 5], rhythm: [0, 1.1, 2.5], dynamics: [0.76, 0.96, 0.85] },
  { degrees: [3, 2, 0], rhythm: [0, 1.2, 2.7], dynamics: [0.88, 0.75, 0.62] },
  { degrees: [0, 1, 2, 4, 2], rhythm: [0, 0.85, 1.75, 2.9, 4.2], dynamics: [0.7, 0.82, 0.94, 1.0, 0.68] },
  { degrees: [5, 4, 2, 1], rhythm: [0, 1.0, 2.1, 3.5], dynamics: [0.92, 0.85, 0.78, 0.64] },
  { degrees: [1, 2, 3, 2], rhythm: [0, 0.95, 2.0, 3.2], dynamics: [0.74, 0.9, 0.96, 0.7] },
  { degrees: [0, 3, 2, 4, 5], rhythm: [0, 0.9, 1.9, 2.9, 4.1], dynamics: [0.72, 0.88, 0.78, 0.95, 0.82] },
];

interface PadVoice {
  oscA: OscillatorNode;
  oscB: OscillatorNode;
  panner: StereoPannerNode;
  gain: GainNode;
}

export interface HarmonyInfo {
  rootHz: number;
  chordName: string;
}

/**
 * Spacious, breathing, melodic generative ambient synthesizer (Endel / Brian Eno style).
 *
 * - Breathing Pad Swells: chords bloom over 4–6s, float softly for 3–5s, and exhale into
 *   1.5–3s of genuine reverberant open air instead of forming a flat static hum.
 * - Quiet Breathing Sub-Drone: >= 6 dB quieter, swelling organically over 12–18s envelopes.
 * - Floating Rhodes Chord Clouds: whisper-soft rolled electric-piano voicings in lush stereo reverb.
 * - Delicate 3–5 Note Pentatonic Melodic Contours: kalimba + harmonic bell phrases with real spacing.
 * - 4 Audibly Distinct Chapters (`Warm Analog Cloud`, `Fifths Shimmer`, `Deep Sub-Ocean`, `Crystalline Pulse`).
 */
export class AmbientSynth {
  private readonly ctx: AudioContext;
  private readonly sampleLoader?: SampleLoader;
  private readonly outputNode: GainNode;

  // Breathing pad & sub-drone paths
  private readonly masterFilter: BiquadFilterNode;
  private readonly padBus: GainNode;
  private readonly padEnvelopeGain: GainNode;

  private readonly droneOsc: OscillatorNode;
  private readonly droneFifthOsc: OscillatorNode;
  private readonly droneFifthGain: GainNode;
  private readonly droneEnvelopeGain: GainNode;
  private readonly droneFilter: BiquadFilterNode;

  // Floating Rhodes cloud & melodic contour buses
  private readonly rhodesCloudBus: GainNode;
  private readonly rhodesCloudFilter: BiquadFilterNode;
  private readonly shimmerBus: GainNode;
  private readonly shimmerWarmFilter: BiquadFilterNode;

  // Shared lush stereo convolution reverb (3.8s warm hall tail)
  private readonly dryGain: GainNode;
  private readonly wetGain: GainNode;
  private readonly convolver: ConvolverNode;

  // Breathing filter LFO
  private readonly filterLfo: OscillatorNode;
  private readonly filterLfoDepth: GainNode;

  // Persistent pad voices (4 voices x 2 detuned oscillators each)
  private readonly padVoices: PadVoice[] = [];

  private keyIndex = 0;
  private variationIndex = 0;
  private chapterIndex = 0;
  private chapterSetting: AmbientChapterSetting = 'auto';
  private melodyEnabled = true;
  private chordIndex = 0;
  private arpStep = 0;
  private contourIndex = 0;
  private brightness = 0.58;

  // Macro-Director long-form modulation state
  private macroOpenness = 0.5;
  private macroDensity = 0.5;
  private macroPadRichness = 0.9;

  private started = false;
  private active = false;
  private disposed = false;

  // Independent breathing schedulers (pad swell, sub-drone breath, melodic contour phrases)
  private nextPadBloomTime = 0;
  private nextDroneBreathTime = 0;
  private nextPhraseTime = 0;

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

    // Warm global low-pass for pad voices
    this.masterFilter = ctx.createBiquadFilter();
    this.masterFilter.type = 'lowpass';
    this.masterFilter.frequency.value = 1650;
    this.masterFilter.Q.value = 0.62;

    this.filterLfo = ctx.createOscillator();
    this.filterLfo.type = 'sine';
    this.filterLfo.frequency.value = 0.065;

    this.filterLfoDepth = ctx.createGain();
    this.filterLfoDepth.gain.value = 170;

    this.filterLfo.connect(this.filterLfoDepth);
    this.filterLfoDepth.connect(this.masterFilter.frequency);

    this.padBus = ctx.createGain();
    this.padBus.gain.value = 0.72;

    // Breathing envelope VCA: blooms & exhales into real open reverberant space!
    this.padEnvelopeGain = ctx.createGain();
    this.padEnvelopeGain.gain.value = 0.0005;

    // Soft, quiet breathing sub-drone (independent slow 12–18s envelopes, never flat hum)
    this.droneOsc = ctx.createOscillator();
    this.droneOsc.type = 'sine';

    this.droneFifthOsc = ctx.createOscillator();
    this.droneFifthOsc.type = 'sine';

    this.droneFifthGain = ctx.createGain();
    this.droneFifthGain.gain.value = 0.14;

    this.droneEnvelopeGain = ctx.createGain();
    this.droneEnvelopeGain.gain.value = 0.0005;

    this.droneFilter = ctx.createBiquadFilter();
    this.droneFilter.type = 'lowpass';
    this.droneFilter.frequency.value = 260;
    this.droneFilter.Q.value = 0.5;

    // Floating electric-piano chord clouds routed warmly into lush stereo reverb
    this.rhodesCloudBus = ctx.createGain();
    this.rhodesCloudBus.gain.value = 0.78;

    this.rhodesCloudFilter = ctx.createBiquadFilter();
    this.rhodesCloudFilter.type = 'lowpass';
    this.rhodesCloudFilter.frequency.value = 2600;
    this.rhodesCloudFilter.Q.value = 0.55;

    // Kalimba + crystalline bell melodic contour bus
    this.shimmerBus = ctx.createGain();
    this.shimmerBus.gain.value = 0.76;

    this.shimmerWarmFilter = ctx.createBiquadFilter();
    this.shimmerWarmFilter.type = 'lowpass';
    this.shimmerWarmFilter.frequency.value = 3600;
    this.shimmerWarmFilter.Q.value = 0.55;

    // Lush 3.8-second stereo algorithmic convolution reverb generated in memory
    this.convolver = ctx.createConvolver();
    this.convolver.buffer = createReverbImpulseResponse(ctx, 3.8, 2.35, 4200);

    this.dryGain = ctx.createGain();
    this.dryGain.gain.value = 0.42;

    this.wetGain = ctx.createGain();
    this.wetGain.gain.value = 0.68;

    // Warm custom PeriodicWave for silky analog pad blooms
    const padReal = new Float32Array([0, 0, 0, 0, 0, 0, 0]);
    const padImag = new Float32Array([0, 1.0, 0.34, 0.18, 0.08, 0.035, 0.015]);
    const warmWave = ctx.createPeriodicWave(padReal, padImag);

    const pans = [-0.55, -0.18, 0.22, 0.58];
    const detunes = [5.5, -4.8, 6.2, -5.6];

    for (let i = 0; i < 4; i++) {
      const oscA = ctx.createOscillator();
      oscA.setPeriodicWave(warmWave);
      oscA.detune.value = detunes[i];

      const oscB = ctx.createOscillator();
      oscB.type = 'triangle';
      oscB.detune.value = -detunes[i] * 0.85;

      const gain = ctx.createGain();
      gain.gain.value = 0.13;

      const panner = ctx.createStereoPanner();
      panner.pan.value = pans[i];

      oscA.connect(gain);
      oscB.connect(gain);
      gain.connect(panner);
      panner.connect(this.padBus);

      this.padVoices.push({ oscA, oscB, panner, gain });
    }

    // Wire Pad -> breathing envelope -> masterFilter -> dry/wet reverb
    this.padBus.connect(this.padEnvelopeGain);
    this.padEnvelopeGain.connect(this.masterFilter);
    this.masterFilter.connect(this.dryGain);
    this.masterFilter.connect(this.convolver);

    // Wire quiet breathing Sub-Drone -> warm LP -> dry + touch of reverb
    this.droneOsc.connect(this.droneEnvelopeGain);
    this.droneFifthOsc.connect(this.droneFifthGain);
    this.droneFifthGain.connect(this.droneEnvelopeGain);
    this.droneEnvelopeGain.connect(this.droneFilter);
    this.droneFilter.connect(this.dryGain);

    // Wire Rhodes Chord Clouds -> warm filter -> mostly wet lush reverb + soft dry presence
    this.rhodesCloudBus.connect(this.rhodesCloudFilter);
    this.rhodesCloudFilter.connect(this.dryGain);
    this.rhodesCloudFilter.connect(this.convolver);

    // Wire Melodic Contours (kalimba + bells) -> warm filter -> dry + generous stereo reverb
    this.shimmerBus.connect(this.shimmerWarmFilter);
    this.shimmerWarmFilter.connect(this.dryGain);
    this.shimmerWarmFilter.connect(this.convolver);

    this.dryGain.connect(this.outputNode);
    this.convolver.connect(this.wetGain);
    this.wetGain.connect(this.outputNode);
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

  private getCurrentChapter(): AmbientChapterSpec {
    if (this.chapterSetting !== 'auto') {
      const locked = AMBIENT_CHAPTERS.find((c) => c.id === this.chapterSetting);
      if (locked) return locked;
    }
    return AMBIENT_CHAPTERS[this.chapterIndex % AMBIENT_CHAPTERS.length];
  }

  private getCurrentChord(): AmbientChord {
    const keyProgs = AMBIENT_PROGRESSIONS[this.keyIndex];
    const prog = keyProgs[this.variationIndex % keyProgs.length];
    return prog[this.chordIndex % prog.length];
  }

  private getNotesForChapter(chord: AmbientChord): readonly [number, number, number, number] {
    const chapter = this.getCurrentChapter();
    if (chapter.openFifthsVoicing) {
      const r = chord.rootMidi;
      return [r, r + 7, r + 14, r + 19];
    }
    return chord.notes;
  }

  start(
    keyIndex: number,
    brightness: number,
    mixGain: number,
    ambientChapter: AmbientChapterSetting = 'auto',
    melodyEnabled = true
  ): void {
    if (this.disposed) return;

    this.keyIndex = normalizeKeyIndex(keyIndex);
    this.brightness = clamp(brightness, 0, 1);
    this.chapterSetting = ambientChapter;
    this.melodyEnabled = melodyEnabled;
    this.active = true;

    const now = this.ctx.currentTime;
    const chord = this.getCurrentChord();

    if (!this.started) {
      this.applyChordImmediate(chord, now);
      this.applyTone(now, 0.05);

      for (const voice of this.padVoices) {
        voice.oscA.start(now);
        voice.oscB.start(now);
      }
      this.droneOsc.start(now);
      this.droneFifthOsc.start(now);
      this.filterLfo.start(now);
      this.started = true;
    } else {
      this.applyChordSmooth(chord, now, 0.45);
      this.applyTone(now, 0.06);
    }

    // Trigger an immediate organic opening bloom, gentle drone breath, and melodic phrase shortly after
    this.nextPadBloomTime = now + 0.08;
    this.nextDroneBreathTime = now + 2.5;
    this.nextPhraseTime = now + 1.6;

    smoothParam(this.outputNode.gain, clamp(mixGain, 0, 1), now, 0.08);
    this.notifyHarmony();
  }

  stop(): void {
    if (this.disposed) return;
    this.active = false;
    const now = this.ctx.currentTime;
    smoothParam(this.outputNode.gain, 0, now, 0.055);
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
      this.chordIndex = 0;
      const chord = this.getCurrentChord();
      if (this.started) {
        this.applyChordSmooth(chord, now, 0.45);
        this.nextPadBloomTime = now + 0.12;
        this.nextPhraseTime = Math.min(this.nextPhraseTime, now + 1.2);
      }
      this.notifyHarmony();
    } else if (chapterChanged && this.started) {
      this.arpStep = 0;
      this.applyChordSmooth(this.getCurrentChord(), now, 0.55);
      this.nextPhraseTime = Math.min(this.nextPhraseTime, now + 0.85);
    }

    this.applyTone(now, 0.06);
    if (this.active) {
      smoothParam(this.outputNode.gain, clamp(mixGain, 0, 1), now, 0.07);
    }
  }

  setMelodyEnabled(enabled: boolean): void {
    if (this.disposed) return;
    this.melodyEnabled = Boolean(enabled);
  }

  /**
   * Smoothly transitions to one of the 4 Sonic Chapters (synced to Macro-Director arcs).
   * Ignored while the user has explicitly locked a specific chapter in The Lab.
   */
  setChapter(index: number): void {
    if (this.disposed || this.chapterSetting !== 'auto') return;
    const normalized =
      ((Math.round(index) % AMBIENT_CHAPTERS.length) + AMBIENT_CHAPTERS.length) %
      AMBIENT_CHAPTERS.length;
    if (normalized === this.chapterIndex) return;
    this.chapterIndex = normalized;
    this.arpStep = 0;

    if (this.started) {
      const now = this.ctx.currentTime;
      this.applyTone(now, 0.75);
      this.nextPhraseTime = Math.min(this.nextPhraseTime, now + 1.1);
    }
  }

  /**
   * Called slowly (~2 Hz) by the engine Macro-Director to evolve timbre over 2–5 minute arcs.
   */
  setMacroState(openness: number, density: number, padRichness: number): void {
    if (this.disposed) return;
    this.macroOpenness = clamp(openness, 0, 1);
    this.macroDensity = clamp(density, 0, 1);
    this.macroPadRichness = clamp(padRichness, 0.65, 1.05);

    if (this.started) {
      this.applyTone(this.ctx.currentTime, 0.8);
    }
  }

  /**
   * Jumps cleanly into a noticeably fresh Sonic Chapter (when in 'auto') + chord progression + immediate musical bloom!
   */
  nextVariation(): void {
    if (this.disposed) return;
    const keyProgs = AMBIENT_PROGRESSIONS[this.keyIndex];
    this.variationIndex = (this.variationIndex + 1) % keyProgs.length;
    if (this.chapterSetting === 'auto') {
      this.chapterIndex = (this.chapterIndex + 1) % AMBIENT_CHAPTERS.length;
    }
    this.chordIndex = (this.chordIndex + 1) % 4;
    this.contourIndex = (this.contourIndex + 1) % MELODIC_CONTOURS.length;
    this.arpStep = 0;

    const now = this.ctx.currentTime;
    if (this.started) {
      this.applyTone(now, 0.3);
      // Gently exhale current swell and bloom right into the fresh chapter & chord
      this.nextPadBloomTime = now + 0.15;
      this.nextPhraseTime = now + 0.75;
    }
    this.notifyHarmony();
  }

  /**
   * Called periodically by the SchedulerClock (every ~25 ms).
   * Orchestrates breathing pad swells with open air, slow sub-drone breaths, floating Rhodes
   * chord petals, and 3–5 note pentatonic melodic contours.
   */
  tick(isAudible: boolean): void {
    if (this.disposed || !this.active || !this.started) return;
    const now = this.ctx.currentTime;
    const chapter = this.getCurrentChapter();

    // 1. Breathing Pad Swell + Floating Rhodes Chord Cloud
    if (now >= this.nextPadBloomTime) {
      const chord = this.getCurrentChord();
      this.applyChordSmooth(chord, now, 0.38);

      const bloomSec = 4.0 + Math.random() * 2.0; // 4–6s slow bloom
      const holdSec = 3.0 + Math.random() * 2.0; // 3–5s soft float
      const decaySec = 3.4 + Math.random() * 1.8; // 3.4–5.2s reverberant exhale
      const airGapSec = chapter.padAirGapSec + Math.random() * 1.1; // 1.8–4.0s real open air

      const peak = clamp(chapter.padPeakGain * this.macroPadRichness, 0.16, 0.72);
      const env = this.padEnvelopeGain.gain;
      const startVal = Math.max(0.0005, env.value);

      env.cancelScheduledValues(now);
      env.setValueAtTime(startVal, now);
      env.linearRampToValueAtTime(peak, now + bloomSec);
      env.linearRampToValueAtTime(peak * 0.86, now + bloomSec + holdSec);
      env.exponentialRampToValueAtTime(0.0008, now + bloomSec + holdSec + decaySec);

      // Float a soft rolled Rhodes chord cloud during bloom when melody is enabled
      if (isAudible && this.melodyEnabled && Math.random() < chapter.rhodesCloudProb) {
        const rhodesDelay = 0.65 + Math.random() * 1.4;
        this.triggerRhodesCloud(chord, now + rhodesDelay, chapter);
      }

      // Advance to the next chord ready for the following bloom after the open-air pause
      this.chordIndex = (this.chordIndex + 1) % 4;
      this.nextPadBloomTime = now + bloomSec + holdSec + decaySec + airGapSec;
      this.notifyHarmony();
    }

    // 2. Quiet Sub-Drone Slow Breathing Swell (12–18s envelope, never flat unbroken hum)
    if (now >= this.nextDroneBreathTime) {
      const inhaleSec = 5.0 + Math.random() * 2.5;
      const sustainSec = 2.0 + Math.random() * 2.0;
      const exhaleSec = 5.0 + Math.random() * 2.5;
      const restSec = 2.5 + Math.random() * 3.5;

      const dronePeak = chapter.dronePeakGain;
      const dEnv = this.droneEnvelopeGain.gain;
      const curVal = Math.max(0.0005, dEnv.value);

      dEnv.cancelScheduledValues(now);
      dEnv.setValueAtTime(curVal, now);
      dEnv.linearRampToValueAtTime(dronePeak, now + inhaleSec);
      dEnv.linearRampToValueAtTime(dronePeak * 0.82, now + inhaleSec + sustainSec);
      dEnv.exponentialRampToValueAtTime(0.0006, now + inhaleSec + sustainSec + exhaleSec);

      this.nextDroneBreathTime = now + inhaleSec + sustainSec + exhaleSec + restSec;
    }

    // 3. Organic Pentatonic Melodic Contours / Crystalline Droplet Phrases (muted when melodyEnabled is false)
    if (isAudible && this.melodyEnabled && now >= this.nextPhraseTime) {
      if (chapter.crystallineArp) {
        const phraseDur = this.scheduleCrystallineArpPhrase(now + 0.05, chapter);
        this.nextPhraseTime =
          now + phraseDur + chapter.phraseGapSec * (0.85 + Math.random() * 0.55);
      } else {
        const phraseDur = this.scheduleMelodicContour(now + 0.06, chapter);
        const densityScale = 1.2 - this.macroDensity * 0.45;
        this.nextPhraseTime =
          now +
          phraseDur +
          Math.max(1.8, chapter.phraseGapSec * densityScale) +
          Math.random() * 2.8;
      }
    }
  }

  private applyTone(now: number, tau: number): void {
    const chapter = this.getCurrentChapter();
    const effectiveBright = clamp(
      this.brightness + chapter.brightnessOffset + (this.macroOpenness - 0.5) * 0.2,
      0,
      1
    );
    const cutoff = 380 * Math.pow(4400 / 380, effectiveBright);
    smoothParam(this.masterFilter.frequency, cutoff, now, tau);
    smoothParam(this.filterLfo.frequency, chapter.filterLfoHz, now, tau);
    smoothParam(this.filterLfoDepth.gain, cutoff * 0.16, now, tau);
    smoothParam(
      this.rhodesCloudFilter.frequency,
      1350 + effectiveBright * 2600,
      now,
      tau
    );
    smoothParam(
      this.shimmerWarmFilter.frequency,
      1900 + effectiveBright * 3400,
      now,
      tau
    );
    smoothParam(this.wetGain.gain, chapter.reverbWet, now, tau);
  }

  private applyChordImmediate(chord: AmbientChord, now: number): void {
    const keyDef = getKeyDefinition(this.keyIndex);
    const droneHz = midiToHz(keyDef.rootMidi - 12);
    this.droneOsc.frequency.setValueAtTime(droneHz, now);
    this.droneFifthOsc.frequency.setValueAtTime(droneHz * 1.5, now);

    const notes = this.getNotesForChapter(chord);
    for (let i = 0; i < this.padVoices.length; i++) {
      const hz = midiToHz(notes[i]);
      this.padVoices[i].oscA.frequency.setValueAtTime(hz, now);
      this.padVoices[i].oscB.frequency.setValueAtTime(hz, now);
    }
  }

  private applyChordSmooth(chord: AmbientChord, now: number, glideSec: number): void {
    const keyDef = getKeyDefinition(this.keyIndex);
    const droneHz = midiToHz(keyDef.rootMidi - 12);
    smoothParam(this.droneOsc.frequency, droneHz, now, glideSec);
    smoothParam(this.droneFifthOsc.frequency, droneHz * 1.5, now, glideSec);

    const notes = this.getNotesForChapter(chord);
    for (let i = 0; i < this.padVoices.length; i++) {
      const hz = midiToHz(notes[i]);
      smoothParam(this.padVoices[i].oscA.frequency, hz, now, glideSec);
      smoothParam(this.padVoices[i].oscB.frequency, hz, now, glideSec);
    }
  }

  /**
   * Soft floating electric-piano chord cloud (sample-first Rhodes with silky synth fallback),
   * rolled gently across 50–120 ms like Brian Eno ambient piano petals dissolving into reverb.
   */
  private triggerRhodesCloud(
    chord: AmbientChord,
    startTime: number,
    chapter: AmbientChapterSpec
  ): void {
    const voicing = this.getNotesForChapter(chord);
    // Pick 3 airy voices (lower octave in Deep Sub-Ocean, upper spread in Fifths Shimmer)
    const octaveOffset =
      chapter.id === 'deep-sub-ocean' ? 0 : chapter.id === 'fifths-shimmer' ? 12 : 0;
    const petalMidis = [
      voicing[0] + octaveOffset,
      voicing[2] + octaveOffset,
      voicing[3] + (chapter.id === 'deep-sub-ocean' ? 0 : 12),
    ];
    const pans = [-0.42, 0.06, 0.44];

    for (let i = 0; i < petalMidis.length; i++) {
      const t = startTime + i * (0.065 + Math.random() * 0.055);
      const dur = 3.8 + Math.random() * 1.6;
      const isFelt = chapter.id === 'felt-piano';
      const gain =
        (isFelt ? 0.095 : chapter.id === 'crystalline-pulse' ? 0.062 : 0.078) *
        (0.85 + Math.random() * 0.2);
      const preferredInst =
        isFelt && this.sampleLoader?.hasInstrument('piano') ? 'piano' : 'rhodes';

      if (this.sampleLoader?.hasInstrument(preferredInst)) {
        const panner = this.ctx.createStereoPanner();
        panner.pan.setValueAtTime(pans[i], t);
        panner.connect(this.rhodesCloudBus);

        const played = this.sampleLoader.playNote(
          preferredInst,
          petalMidis[i],
          t,
          gain,
          dur,
          panner,
          (Math.random() - 0.5) * 4
        );
        if (played) {
          setTimeout(() => panner.disconnect(), (dur + 1.4) * 1000);
          continue;
        }
        panner.disconnect();
      }

      // Warm soft Rhodes petal fallback before sample kit finishes decoding
      this.triggerSoftRhodesSynthPetal(petalMidis[i], t, pans[i], gain * 0.72, dur);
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

    osc.onended = () => {
      osc.disconnect();
      harmonic.disconnect();
      harmGain.disconnect();
      env.disconnect();
      panner.disconnect();
    };
  }

  /**
   * Schedules a musical 3–5 note pentatonic melodic contour (rising arch, gentle cascade, or sigh)
   * with smooth stereo trajectory and organic rubato spacing. Returns total phrase span in seconds.
   */
  private scheduleMelodicContour(
    startTime: number,
    chapter: AmbientChapterSpec
  ): number {
    const keyDef = getKeyDefinition(this.keyIndex);
    const contour =
      MELODIC_CONTOURS[this.contourIndex % MELODIC_CONTOURS.length];
    this.contourIndex = (this.contourIndex + 1 + Math.floor(Math.random() * 2)) % MELODIC_CONTOURS.length;

    const baseOctave =
      chapter.id === 'deep-sub-ocean' ? 12 : chapter.id === 'fifths-shimmer' ? 24 : 12;
    const startPan = (Math.random() < 0.5 ? -1 : 1) * (0.45 + Math.random() * 0.25);
    const endPan = -startPan * 0.75;
    const stepSec = chapter.phraseNoteStepSec * (0.9 + Math.random() * 0.22);

    let lastOffset = 0;
    const count = contour.degrees.length;

    for (let i = 0; i < count; i++) {
      const deg = contour.degrees[i];
      const octaveWrap = Math.floor(deg / keyDef.pentatonic.length) * 12;
      const semitone = keyDef.pentatonic[deg % keyDef.pentatonic.length];
      const midi = keyDef.rootMidi + baseOctave + octaveWrap + semitone;

      const rubato = (Math.random() - 0.5) * 0.07;
      const offset = Math.max(0, contour.rhythm[i] * stepSec + rubato);
      lastOffset = Math.max(lastOffset, offset);

      const t = startTime + offset;
      const frac = count > 1 ? i / (count - 1) : 0.5;
      const pan = startPan + (endPan - startPan) * frac;
      const dyn = contour.dynamics[i];

      const useFeltPiano =
        chapter.id === 'felt-piano' && this.sampleLoader?.hasInstrument('piano');
      const useKalimba =
        !useFeltPiano &&
        this.sampleLoader?.hasInstrument('shimmer') &&
        Math.random() < chapter.kalimbaRatio;

      if (useFeltPiano && this.sampleLoader) {
        const panner = this.ctx.createStereoPanner();
        panner.pan.setValueAtTime(pan * 0.65, t);
        panner.connect(this.rhodesCloudBus);

        const dur = 3.2 + Math.random() * 1.6;
        const played = this.sampleLoader.playNote(
          'piano',
          midi,
          t,
          0.095 * dyn,
          dur,
          panner,
          (Math.random() - 0.5) * 3
        );
        if (played) {
          setTimeout(() => panner.disconnect(), (dur + 1.2) * 1000);
          continue;
        }
        panner.disconnect();
      }

      if (useKalimba && this.sampleLoader) {
        const panner = this.ctx.createStereoPanner();
        panner.pan.setValueAtTime(pan, t);
        panner.connect(this.shimmerBus);

        const dur = 2.4 + Math.random() * 1.4;
        const played = this.sampleLoader.playNote(
          'shimmer',
          midi,
          t,
          0.085 * dyn,
          dur,
          panner,
          (Math.random() - 0.5) * 5
        );
        if (played) {
          setTimeout(() => panner.disconnect(), (dur + 1.3) * 1000);
          continue;
        }
        panner.disconnect();
      }

      this.triggerBellVoice(midi, t, pan, 0.056 * dyn, 3.0 + Math.random() * 1.4);
    }

    return lastOffset + 1.2;
  }

  /**
   * Schedules a gentle 4–6 note rhythmic stereo arpeggiated droplet motif for `Crystalline Pulse`.
   */
  private scheduleCrystallineArpPhrase(
    startTime: number,
    chapter: AmbientChapterSpec
  ): number {
    const keyDef = getKeyDefinition(this.keyIndex);
    const pattern = [0, 2, 4, 2, 3, 1, 4, 5];
    const noteCount = 4 + (Math.random() < 0.5 ? 2 : 0);
    const stepSec = chapter.phraseNoteStepSec * (0.94 + Math.random() * 0.14);

    for (let i = 0; i < noteCount; i++) {
      const deg = pattern[(this.arpStep + i) % pattern.length];
      const octaveWrap = Math.floor(deg / keyDef.pentatonic.length) * 12;
      const semitone = keyDef.pentatonic[deg % keyDef.pentatonic.length];
      const midi = keyDef.rootMidi + 12 + octaveWrap + semitone;

      const t = startTime + i * stepSec;
      const pan = ((this.arpStep + i) % 2 === 0 ? -1 : 1) * (0.3 + Math.random() * 0.34);
      const accent = i === 0 ? 1.0 : i === noteCount - 1 ? 0.72 : 0.85;

      if (
        this.sampleLoader?.hasInstrument('shimmer') &&
        Math.random() < chapter.kalimbaRatio
      ) {
        const panner = this.ctx.createStereoPanner();
        panner.pan.setValueAtTime(pan, t);
        panner.connect(this.shimmerBus);

        const dur = 1.9 + Math.random() * 0.8;
        const played = this.sampleLoader.playNote(
          'shimmer',
          midi,
          t,
          0.072 * accent,
          dur,
          panner,
          (Math.random() - 0.5) * 4
        );
        if (played) {
          setTimeout(() => panner.disconnect(), (dur + 1.2) * 1000);
          continue;
        }
        panner.disconnect();
      }

      this.triggerBellVoice(midi, t, pan, 0.048 * accent, 2.3);
    }

    this.arpStep = (this.arpStep + noteCount) % pattern.length;
    return noteCount * stepSec;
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

    oscFund.onended = () => {
      oscFund.disconnect();
      oscBell.disconnect();
      bellGain.disconnect();
      env.disconnect();
      panner.disconnect();
    };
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
      for (const voice of this.padVoices) {
        try {
          voice.oscA.stop();
          voice.oscB.stop();
        } catch {
          // ignore
        }
      }
      try {
        this.droneOsc.stop();
        this.droneFifthOsc.stop();
        this.filterLfo.stop();
      } catch {
        // ignore
      }
    }

    for (const voice of this.padVoices) {
      voice.oscA.disconnect();
      voice.oscB.disconnect();
      voice.gain.disconnect();
      voice.panner.disconnect();
    }

    this.droneOsc.disconnect();
    this.droneFifthOsc.disconnect();
    this.droneFifthGain.disconnect();
    this.droneEnvelopeGain.disconnect();
    this.droneFilter.disconnect();
    this.filterLfo.disconnect();
    this.filterLfoDepth.disconnect();
    this.padBus.disconnect();
    this.padEnvelopeGain.disconnect();
    this.rhodesCloudBus.disconnect();
    this.rhodesCloudFilter.disconnect();
    this.shimmerBus.disconnect();
    this.shimmerWarmFilter.disconnect();
    this.masterFilter.disconnect();
    this.convolver.disconnect();
    this.dryGain.disconnect();
    this.wetGain.disconnect();
    this.outputNode.disconnect();
  }
}
