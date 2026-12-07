import type { MentalMode } from '../types/audio';
import { computeLocalSolarWindow, getCurrentLocalMinutes } from '../lighting/celestial';
import { clamp, getKeyDefinition, midiToHz, normalizeKeyIndex } from './utils';

export type ModalFamily =
  | 'velvet-minor'
  | 'dorian-warmth'
  | 'lydian-major'
  | 'quartal-drift';

export type CircadianPhase = 'dawn' | 'day' | 'golden' | 'moonlit';

export type ChordRole =
  | 'tonic'
  | 'mediant'
  | 'subdominant'
  | 'predominant'
  | 'dominant'
  | 'borrowed';

export interface GenerativeChord {
  /** Human-readable jazz/ambient chord symbol, e.g. "Cm9/Bb", "Ebmaj9", "F#m11" */
  name: string;
  /** Chord root pitch class (0..11) */
  rootPc: number;
  /** Chord root MIDI in octave 3 (44..55) for Ambient bass/pad reference */
  rootMidi: number;
  /** Played upright bass MIDI in octave 1-2 (33..44) — may be a slash-chord inversion or pedal! */
  bassMidi: number;
  /** 4-note smooth voice-led close/rootless jazz voicing (Lo-Fi keys) */
  lofiVoicing: readonly [number, number, number, number];
  /** 4-note smooth voice-led lush spread voicing (Ambient pads & petals) */
  ambientVoicing: readonly [number, number, number, number];
  /** Pitch classes (0..11) that are prime chord/guide tones (3rd, 7th, 9th, 5th, root) */
  guideTonesPc: readonly number[];
  /** Scale-safe passing pitch classes (0..11) for current key + chord */
  chordScalePc: readonly number[];
  /** Functional role inside the modal family */
  role: ChordRole;
  /** Optional beat-3 split chord for variable harmonic rhythm (2 chords in 1 turnaround bar!) */
  beat3Chord?: GenerativeChord;
}

interface PhraseStepPlan {
  templateId: string;
  /** Optional slash-chord / pedal bass semitone offset relative to tonicPc */
  bassOffset?: number;
  /** Optional beat-3 turnaround chord template ID for 2-chords-in-1-bar harmonic motion */
  beat3TemplateId?: string;
}

export interface KeyContextSnapshot {
  tonicPc: number;
  tonicName: string;
  keyLabel: string;
  modalFamily: ModalFamily;
  rootMidi: number;
  rootHz: number;
  scale: readonly number[];
  pentatonic: readonly number[];
}

interface ChordTemplate {
  id: string;
  rootOffset: number;
  suffix: string;
  role: ChordRole;
  /** Intervals above chord root for rootless/rich 4-note Lo-Fi voicing */
  lofiIntervals: readonly [number, number, number, number];
  /** Intervals above chord root for airy 4-note Ambient pad voicing */
  ambientIntervals: readonly [number, number, number, number];
  /** Most expressive melodic guide intervals above chord root (ordered by preference) */
  guideIntervals: readonly number[];
  /** Weighted next-chord transitions: [targetId, weight] */
  transitions: readonly (readonly [string, number])[];
}

interface ModalSpec {
  id: ModalFamily;
  scale: readonly number[];
  pentatonic: readonly number[];
  isMinorFlavor: boolean;
  chords: readonly ChordTemplate[];
}

const FLAT_NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'] as const;
const SHARP_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] as const;

const SHARP_MAJOR_KEYS = new Set([2, 4, 7, 9, 11]); // D, E, G, A, B major
const SHARP_MINOR_KEYS = new Set([4, 9, 11]); // Em, Am, Bm

const MODAL_SPECS: Record<ModalFamily, ModalSpec> = {
  'velvet-minor': {
    id: 'velvet-minor',
    scale: [0, 2, 3, 5, 7, 8, 10],
    pentatonic: [0, 3, 5, 7, 10],
    isMinorFlavor: true,
    chords: [
      {
        id: 'i9',
        rootOffset: 0,
        suffix: 'm9',
        role: 'tonic',
        lofiIntervals: [3, 7, 10, 14],
        ambientIntervals: [0, 7, 10, 14],
        guideIntervals: [3, 10, 14, 7, 0],
        transitions: [
          ['bVImaj7', 0.28],
          ['iv9', 0.24],
          ['bIIImaj9', 0.18],
          ['bVII6', 0.16],
          ['iiø7', 0.08],
          ['v9', 0.06],
        ],
      },
      {
        id: 'bVImaj7',
        rootOffset: 8,
        suffix: 'maj9',
        role: 'mediant',
        lofiIntervals: [4, 7, 11, 14],
        ambientIntervals: [0, 7, 11, 14],
        guideIntervals: [4, 11, 14, 7, 0],
        transitions: [
          ['bIIImaj9', 0.28],
          ['iv9', 0.24],
          ['bVII6', 0.2],
          ['V9', 0.14],
          ['v9', 0.14],
        ],
      },
      {
        id: 'bIIImaj9',
        rootOffset: 3,
        suffix: 'maj9',
        role: 'mediant',
        lofiIntervals: [4, 7, 11, 14],
        ambientIntervals: [0, 7, 11, 14],
        guideIntervals: [4, 11, 14, 7, 0],
        transitions: [
          ['bVII6', 0.3],
          ['iv9', 0.24],
          ['bVImaj7', 0.2],
          ['i9', 0.16],
          ['iiø7', 0.1],
        ],
      },
      {
        id: 'bVII6',
        rootOffset: 10,
        suffix: '6/9',
        role: 'subdominant',
        lofiIntervals: [4, 7, 9, 14],
        ambientIntervals: [0, 7, 9, 14],
        guideIntervals: [4, 9, 14, 7, 0],
        transitions: [
          ['i9', 0.34],
          ['bVImaj7', 0.24],
          ['bIIImaj9', 0.22],
          ['iv9', 0.2],
        ],
      },
      {
        id: 'iv9',
        rootOffset: 5,
        suffix: 'm9',
        role: 'predominant',
        lofiIntervals: [3, 7, 10, 14],
        ambientIntervals: [0, 7, 10, 14],
        guideIntervals: [3, 10, 14, 7, 0],
        transitions: [
          ['bVII6', 0.26],
          ['v9', 0.24],
          ['i9', 0.2],
          ['bVImaj7', 0.16],
          ['V9', 0.14],
        ],
      },
      {
        id: 'v9',
        rootOffset: 7,
        suffix: 'm9',
        role: 'dominant',
        lofiIntervals: [3, 7, 10, 14],
        ambientIntervals: [0, 7, 10, 14],
        guideIntervals: [3, 10, 14, 7, 0],
        transitions: [
          ['i9', 0.42],
          ['bVImaj7', 0.26],
          ['iv9', 0.18],
          ['bIIImaj9', 0.14],
        ],
      },
      {
        id: 'iiø7',
        rootOffset: 2,
        suffix: 'm7b5',
        role: 'predominant',
        lofiIntervals: [3, 6, 10, 12],
        ambientIntervals: [0, 6, 10, 15],
        guideIntervals: [3, 10, 6, 0],
        transitions: [
          ['V9', 0.45],
          ['v9', 0.35],
          ['bVImaj7', 0.2],
        ],
      },
      {
        id: 'V9',
        rootOffset: 7,
        suffix: '9sus4',
        role: 'borrowed',
        lofiIntervals: [5, 7, 10, 14],
        ambientIntervals: [0, 5, 10, 14],
        guideIntervals: [5, 10, 14, 7, 0],
        transitions: [
          ['i9', 0.68],
          ['bVImaj7', 0.32],
        ],
      },
    ],
  },
  'dorian-warmth': {
    id: 'dorian-warmth',
    scale: [0, 2, 3, 5, 7, 9, 10],
    pentatonic: [0, 3, 5, 7, 10],
    isMinorFlavor: true,
    chords: [
      {
        id: 'i9',
        rootOffset: 0,
        suffix: 'm9',
        role: 'tonic',
        lofiIntervals: [3, 7, 10, 14],
        ambientIntervals: [0, 7, 10, 14],
        guideIntervals: [3, 10, 14, 7, 0],
        transitions: [
          ['IV13', 0.3],
          ['bVIImaj9', 0.24],
          ['ii9', 0.2],
          ['bIIImaj9', 0.16],
          ['v9', 0.1],
        ],
      },
      {
        id: 'IV13',
        rootOffset: 5,
        suffix: '9',
        role: 'subdominant',
        lofiIntervals: [4, 7, 10, 14],
        ambientIntervals: [0, 7, 9, 14],
        guideIntervals: [4, 9, 14, 7, 0],
        transitions: [
          ['i9', 0.34],
          ['bVIImaj9', 0.24],
          ['bIIImaj9', 0.22],
          ['ii9', 0.2],
        ],
      },
      {
        id: 'bVIImaj9',
        rootOffset: 10,
        suffix: 'maj9',
        role: 'subdominant',
        lofiIntervals: [4, 7, 11, 14],
        ambientIntervals: [0, 7, 11, 14],
        guideIntervals: [4, 11, 14, 7, 0],
        transitions: [
          ['i9', 0.32],
          ['IV13', 0.24],
          ['v9', 0.22],
          ['bIIImaj9', 0.22],
        ],
      },
      {
        id: 'ii9',
        rootOffset: 2,
        suffix: 'm9',
        role: 'predominant',
        lofiIntervals: [3, 7, 10, 14],
        ambientIntervals: [0, 7, 10, 14],
        guideIntervals: [3, 10, 14, 7, 0],
        transitions: [
          ['v9', 0.34],
          ['IV13', 0.28],
          ['bIIImaj9', 0.22],
          ['i11', 0.16],
        ],
      },
      {
        id: 'bIIImaj9',
        rootOffset: 3,
        suffix: 'maj9',
        role: 'mediant',
        lofiIntervals: [4, 7, 11, 14],
        ambientIntervals: [0, 7, 11, 14],
        guideIntervals: [4, 11, 14, 7, 0],
        transitions: [
          ['IV13', 0.32],
          ['bVIImaj9', 0.28],
          ['ii9', 0.22],
          ['i9', 0.18],
        ],
      },
      {
        id: 'v9',
        rootOffset: 7,
        suffix: 'm9',
        role: 'dominant',
        lofiIntervals: [3, 7, 10, 14],
        ambientIntervals: [0, 7, 10, 14],
        guideIntervals: [3, 10, 14, 7, 0],
        transitions: [
          ['i9', 0.44],
          ['IV13', 0.26],
          ['bVIImaj9', 0.18],
          ['i11', 0.12],
        ],
      },
      {
        id: 'i11',
        rootOffset: 0,
        suffix: 'm11',
        role: 'tonic',
        lofiIntervals: [3, 7, 10, 17],
        ambientIntervals: [0, 5, 10, 14],
        guideIntervals: [5, 10, 14, 3, 0],
        transitions: [
          ['IV13', 0.36],
          ['bVIImaj9', 0.32],
          ['bIIImaj9', 0.32],
        ],
      },
    ],
  },
  'lydian-major': {
    id: 'lydian-major',
    scale: [0, 2, 4, 5, 7, 9, 11],
    pentatonic: [0, 2, 4, 7, 9],
    isMinorFlavor: false,
    chords: [
      {
        id: 'Imaj9',
        rootOffset: 0,
        suffix: 'maj9',
        role: 'tonic',
        lofiIntervals: [4, 7, 11, 14],
        ambientIntervals: [0, 7, 11, 14],
        guideIntervals: [4, 11, 14, 7, 0],
        transitions: [
          ['vi9', 0.26],
          ['IVmaj9', 0.26],
          ['ii9', 0.2],
          ['iii7', 0.16],
          ['V9sus4', 0.12],
        ],
      },
      {
        id: 'vi9',
        rootOffset: 9,
        suffix: 'm9',
        role: 'mediant',
        lofiIntervals: [3, 7, 10, 14],
        ambientIntervals: [0, 7, 10, 14],
        guideIntervals: [3, 10, 14, 7, 0],
        transitions: [
          ['IVmaj9', 0.32],
          ['ii9', 0.3],
          ['V9sus4', 0.2],
          ['iii7', 0.18],
        ],
      },
      {
        id: 'IVmaj9',
        rootOffset: 5,
        suffix: 'maj9',
        role: 'subdominant',
        lofiIntervals: [4, 7, 11, 14],
        ambientIntervals: [0, 7, 11, 14],
        guideIntervals: [4, 11, 14, 7, 0],
        transitions: [
          ['Imaj9', 0.24],
          ['iii7', 0.22],
          ['V9sus4', 0.22],
          ['ii9', 0.18],
          ['iv9', 0.14],
        ],
      },
      {
        id: 'ii9',
        rootOffset: 2,
        suffix: 'm9',
        role: 'predominant',
        lofiIntervals: [3, 7, 10, 14],
        ambientIntervals: [0, 7, 10, 14],
        guideIntervals: [3, 10, 14, 7, 0],
        transitions: [
          ['V9sus4', 0.42],
          ['iii7', 0.22],
          ['IVmaj9', 0.2],
          ['Imaj9', 0.16],
        ],
      },
      {
        id: 'iii7',
        rootOffset: 4,
        suffix: 'm7',
        role: 'mediant',
        lofiIntervals: [3, 7, 10, 12],
        ambientIntervals: [0, 7, 10, 15],
        guideIntervals: [3, 10, 7, 0],
        transitions: [
          ['vi9', 0.34],
          ['IVmaj9', 0.3],
          ['ii9', 0.24],
          ['iv9', 0.12],
        ],
      },
      {
        id: 'V9sus4',
        rootOffset: 7,
        suffix: '9sus4',
        role: 'dominant',
        lofiIntervals: [5, 7, 10, 14],
        ambientIntervals: [0, 5, 10, 14],
        guideIntervals: [5, 10, 14, 7, 0],
        transitions: [
          ['Imaj9', 0.48],
          ['vi9', 0.3],
          ['IVmaj9', 0.22],
        ],
      },
      {
        id: 'iv9',
        rootOffset: 5,
        suffix: 'm9',
        role: 'borrowed',
        lofiIntervals: [3, 7, 10, 14],
        ambientIntervals: [0, 7, 10, 14],
        guideIntervals: [3, 10, 14, 7, 0],
        transitions: [
          ['Imaj9', 0.56],
          ['iii7', 0.24],
          ['V9sus4', 0.2],
        ],
      },
    ],
  },
  'quartal-drift': {
    id: 'quartal-drift',
    scale: [0, 2, 3, 5, 7, 9, 10],
    pentatonic: [0, 2, 5, 7, 10],
    isMinorFlavor: true,
    chords: [
      {
        id: 'i11',
        rootOffset: 0,
        suffix: 'm11',
        role: 'tonic',
        lofiIntervals: [3, 7, 10, 17],
        ambientIntervals: [0, 7, 10, 17],
        guideIntervals: [5, 10, 14, 7, 0],
        transitions: [
          ['bVII6/9', 0.28],
          ['iv11', 0.26],
          ['bVImaj9', 0.24],
          ['bIII6/9', 0.22],
        ],
      },
      {
        id: 'bVII6/9',
        rootOffset: 10,
        suffix: '6/9',
        role: 'subdominant',
        lofiIntervals: [4, 7, 9, 14],
        ambientIntervals: [0, 7, 9, 14],
        guideIntervals: [4, 9, 14, 7, 0],
        transitions: [
          ['i11', 0.3],
          ['iv11', 0.26],
          ['bIII6/9', 0.24],
          ['v11', 0.2],
        ],
      },
      {
        id: 'iv11',
        rootOffset: 5,
        suffix: 'm11',
        role: 'predominant',
        lofiIntervals: [3, 7, 10, 17],
        ambientIntervals: [0, 7, 10, 17],
        guideIntervals: [5, 10, 14, 3, 0],
        transitions: [
          ['v11', 0.3],
          ['bVII6/9', 0.26],
          ['i11', 0.24],
          ['bVImaj9', 0.2],
        ],
      },
      {
        id: 'bVImaj9',
        rootOffset: 8,
        suffix: 'maj9',
        role: 'mediant',
        lofiIntervals: [4, 7, 11, 14],
        ambientIntervals: [0, 7, 11, 14],
        guideIntervals: [4, 11, 14, 7, 0],
        transitions: [
          ['bIII6/9', 0.32],
          ['bVII6/9', 0.28],
          ['iv11', 0.22],
          ['i11', 0.18],
        ],
      },
      {
        id: 'v11',
        rootOffset: 7,
        suffix: 'm11',
        role: 'dominant',
        lofiIntervals: [3, 7, 10, 17],
        ambientIntervals: [0, 7, 10, 17],
        guideIntervals: [5, 10, 14, 7, 0],
        transitions: [
          ['i11', 0.42],
          ['bVImaj9', 0.28],
          ['bIII6/9', 0.18],
          ['iv11', 0.12],
        ],
      },
      {
        id: 'bIII6/9',
        rootOffset: 3,
        suffix: '6/9',
        role: 'mediant',
        lofiIntervals: [4, 7, 9, 14],
        ambientIntervals: [0, 7, 9, 14],
        guideIntervals: [4, 9, 14, 7, 0],
        transitions: [
          ['iv11', 0.3],
          ['bVII6/9', 0.28],
          ['i11', 0.24],
          ['v11', 0.18],
        ],
      },
    ],
  },
};

// Monotonic entropy salt so even back-to-back sessions in the same millisecond diverge cleanly
let sessionEntropyCounter = 1;

export function createSessionEntropySeed(): number {
  let raw = (Date.now() ^ Math.imul(sessionEntropyCounter++, 0x9e3779b1)) >>> 0;
  if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
    raw ^= Math.floor(performance.now() * 1000) >>> 0;
  }
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const arr = new Uint32Array(1);
    crypto.getRandomValues(arr);
    raw ^= arr[0];
  } else {
    raw ^= Math.floor(Math.random() * 0xffffffff) >>> 0;
  }
  return (raw || 0x13579bdf) >>> 0;
}

/** Fast deterministic 32-bit Mulberry32 PRNG */
export class SeededRng {
  private state: number;

  constructor(seed: number) {
    this.state = (seed >>> 0) || 0x6d2b79f5;
  }

  next(): number {
    this.state = (this.state + 0x6d2b79f5) | 0;
    let t = Math.imul(this.state ^ (this.state >>> 15), 1 | this.state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  range(min: number, max: number): number {
    return min + this.next() * (max - min);
  }

  int(minInclusive: number, maxInclusive: number): number {
    return minInclusive + Math.floor(this.next() * (maxInclusive - minInclusive + 1));
  }

  pick<T>(items: readonly T[]): T {
    return items[Math.floor(this.next() * items.length) % items.length];
  }

  weightedPick<T>(entries: readonly (readonly [T, number])[]): T {
    let total = 0;
    for (let i = 0; i < entries.length; i++) {
      total += Math.max(0, entries[i][1]);
    }
    if (total <= 0) return entries[0][0];
    let r = this.next() * total;
    for (let i = 0; i < entries.length; i++) {
      r -= Math.max(0, entries[i][1]);
      if (r <= 0) return entries[i][0];
    }
    return entries[entries.length - 1][0];
  }
}

export function getCircadianPhase(minutes?: number): CircadianPhase {
  try {
    const nowMin = minutes ?? getCurrentLocalMinutes();
    const solar = computeLocalSolarWindow(new Date());
    if (nowMin >= solar.sunriseMin - 30 && nowMin < solar.sunriseMin + 120) {
      return 'dawn';
    }
    if (nowMin >= solar.sunriseMin + 120 && nowMin < solar.sunsetMin - 75) {
      return 'day';
    }
    if (nowMin >= solar.sunsetMin - 75 && nowMin < solar.sunsetMin + 45) {
      return 'golden';
    }
    return 'moonlit';
  } catch {
    return 'golden';
  }
}

function pcToName(pc: number, useSharps: boolean): string {
  const norm = ((pc % 12) + 12) % 12;
  return useSharps ? SHARP_NAMES[norm] : FLAT_NAMES[norm];
}

function tonicRootMidi(pc: number): number {
  const norm = ((pc % 12) + 12) % 12;
  // Keeps tonic nicely in octave 3 / upper 2 (Ab2=44 .. G3=55)
  return norm >= 8 ? 36 + norm : 48 + norm;
}

function bassMidiForPc(pc: number): number {
  const norm = ((pc % 12) + 12) % 12;
  // Keeps upright double bass squarely in [A1=33 .. Ab2=44] (55 Hz .. 104 Hz)
  return norm >= 9 ? 24 + norm : 36 + norm;
}

function uniqueSorted(nums: number[]): number[] {
  return Array.from(new Set(nums)).sort((a, b) => a - b);
}

/**
 * Automatic minimal-motion 4-voice leading.
 * Places target pitch classes inside [minMidi, maxMidi] so total voice movement from
 * `prevVoicing` is minimized while keeping voices strictly sorted low-to-high and
 * preventing muddy low-interval clusters (< 3 semitones below MIDI 52).
 */
export function voiceLeadChord(
  rootPc: number,
  intervals: readonly [number, number, number, number],
  prevVoicing: readonly [number, number, number, number] | null,
  minMidi: number,
  maxMidi: number,
  spreadBias = 0
): readonly [number, number, number, number] {
  const targetPcs = intervals.map((iv) => (((rootPc + iv) % 12) + 12) % 12);

  // Build candidate 4-note voicings across all 4 cyclic rotations & octave anchor shifts
  const candidates: [number, number, number, number][] = [];
  for (let rot = 0; rot < 4; rot++) {
    for (let baseOct = 2; baseOct <= 5; baseOct++) {
      const notes: number[] = [];
      let cursor = baseOct * 12 + targetPcs[rot];
      if (cursor < minMidi - 2 || cursor > maxMidi - 7) continue;
      notes.push(cursor);
      let valid = true;
      for (let i = 1; i < 4; i++) {
        const pc = targetPcs[(rot + i) % 4];
        let n = cursor + (((pc - (cursor % 12)) + 12) % 12);
        if (n === cursor) n += 12;
        // Optional open-spread lift for Ambient pads on upper voices
        if (spreadBias > 0 && i === 1 && n - cursor < 5 && n + 12 <= maxMidi) {
          n += 12;
        }
        if (n > maxMidi + 2) {
          valid = false;
          break;
        }
        notes.push(n);
        cursor = n;
      }
      if (!valid) continue;
      const sorted = notes.sort((a, b) => a - b) as [number, number, number, number];
      if (sorted[0] >= minMidi && sorted[3] <= maxMidi) {
        candidates.push(sorted);
      }
    }
  }

  if (candidates.length === 0) {
    // Fallback deterministic placement inside window
    const base = Math.max(minMidi, Math.min(maxMidi - 14, 48 + rootPc));
    const fallback = intervals
      .map((iv) => clamp(base + iv, minMidi, maxMidi))
      .sort((a, b) => a - b) as [number, number, number, number];
    return fallback;
  }

  const centerTarget = (minMidi + maxMidi) * 0.5;
  let best = candidates[0];
  let bestCost = Number.POSITIVE_INFINITY;

  for (const cand of candidates) {
    let cost = 0;

    // 1. Minimal voice-leading distance from previous chord
    if (prevVoicing) {
      let motion = 0;
      for (let i = 0; i < 4; i++) {
        motion += Math.abs(cand[i] - prevVoicing[i]);
      }
      cost += motion * 1.15;
      // Gentle penalty if literally identical notes despite chord change
      if (motion === 0) cost += 2.5;
    }

    // 2. Keep voicing comfortably centered in register window
    const mean = (cand[0] + cand[1] + cand[2] + cand[3]) * 0.25;
    cost += Math.abs(mean - centerTarget) * 0.65;

    // 3. Strictly reject harsh adjacent minor-2nd (1-semitone) crunches & muddy low clusters
    for (let i = 0; i < 3; i++) {
      const gap = cand[i + 1] - cand[i];
      if (gap === 1) {
        cost += 48.0; // Never stack a 1-semitone crunch inside warm focus chords
      } else if (gap === 2 && cand[i] < 55) {
        cost += 14.0; // Keep low-register voicings clean & open
      }
    }
    if (cand[0] < 52 && cand[1] - cand[0] < 3) {
      cost += 12.0;
    }

    // 4. Ideal hand span (~10..15 semitones for Lo-Fi close jazz, ~15..22 for Ambient open spread)
    const span = cand[3] - cand[0];
    const idealSpan = spreadBias > 0 ? 18 : 11.5;
    cost += Math.abs(span - idealSpan) * 0.4;

    if (cost < bestCost) {
      bestCost = cost;
      best = cand;
    }
  }

  return best;
}

/**
 * 12-Key Session Identity + Functional Voice-Led Markov Harmony Engine.
 *
 * Shared between AmbientSynth and LofiSynth so Hybrid mode stays 100% harmonically
 * synchronized, every session wakes into a fresh key/modal identity with circadian
 * affinity, and multi-hour sessions drift smoothly across circle-of-fifths pivot
 * modulations with automatic minimal-motion 4-voice leading.
 */
export class GenerativeHarmonyEngine {
  private rng: SeededRng;
  private tonicPc = 0;
  private modalFamily: ModalFamily = 'velvet-minor';
  private keyLockedToLegacy = false;
  private mode: MentalMode = 'focus';
  private sessionSeed = 0;

  private currentStepPlan: PhraseStepPlan = { templateId: 'i9' };
  private nextStepPlan: PhraseStepPlan = { templateId: 'bVImaj7' };
  private currentChord: GenerativeChord;
  private nextChord: GenerativeChord;

  private prevLofiVoicing: readonly [number, number, number, number] | null = null;
  private prevAmbientVoicing: readonly [number, number, number, number] | null = null;

  private phraseLength = 4;
  private stepInPhrase = 0;
  private elapsedSinceModulationSec = 0;
  private modulationTargetSec = 330; // 4.5 - 7.0 minutes per settled movement
  private totalSteps = 0;

  // Cohesive A / A' / B / A song identity with slash-chord & pedal-point progressions
  private homeTheme: PhraseStepPlan[] = [];
  private activePhrasePlan: PhraseStepPlan[] = [];
  private phrasesInMovement = 0;
  private consecutiveBridgePhrases = 0;

  constructor(seed?: number) {
    this.sessionSeed = seed ?? createSessionEntropySeed();
    this.rng = new SeededRng(this.sessionSeed);
    this.homeTheme = this.composeHomeTheme();
    this.activePhrasePlan = this.homeTheme.map((s) => ({ ...s }));
    this.phraseLength = this.activePhrasePlan.length;
    this.currentStepPlan = this.activePhrasePlan[0];
    this.currentChord = this.buildChordFromPlan(this.currentStepPlan, false);
    this.nextStepPlan =
      this.activePhrasePlan[1] ?? {
        templateId: this.pickNextTemplateId(this.currentStepPlan.templateId, 1, this.phraseLength),
      };
    this.nextChord = this.buildChordFromPlan(this.nextStepPlan, true);
  }

  getSeed(): number {
    return this.sessionSeed;
  }

  getKeyContext(): KeyContextSnapshot {
    const spec = this.getSpec();
    const useSharps = this.shouldUseSharps();
    const tonicName = pcToName(this.tonicPc, useSharps);
    const rootMidi = tonicRootMidi(this.tonicPc);
    const qualitySuffix =
      spec.id === 'lydian-major' ? 'maj' : spec.id === 'dorian-warmth' ? 'm (Dor)' : 'm';
    return {
      tonicPc: this.tonicPc,
      tonicName,
      keyLabel: `${tonicName}${qualitySuffix}`,
      modalFamily: this.modalFamily,
      rootMidi,
      rootHz: midiToHz(rootMidi),
      scale: spec.scale,
      pentatonic: spec.pentatonic,
    };
  }

  getCurrentChord(): GenerativeChord {
    return this.currentChord;
  }

  peekNextChord(): GenerativeChord {
    return this.nextChord;
  }

  /**
   * Pure open tonic-fifth-ninth modal halo for Ambient pads in Hybrid mode (`Steady`/`Lucid`).
   * Guaranteed consonant over every diatonic chord change so slow 13–31s pad swells never clash
   * with LofiSynth's bar-by-bar jazz piano harmony.
   */
  getHybridHaloNotes(): readonly [number, number, number, number] {
    const r = clamp(tonicRootMidi(this.tonicPc), 45, 55);
    return [r, r + 7, r + 12, r + 14];
  }

  getPhraseState(): { stepInPhrase: number; phraseLength: number; totalSteps: number } {
    return {
      stepInPhrase: this.stepInPhrase,
      phraseLength: this.phraseLength,
      totalSteps: this.totalSteps,
    };
  }

  /**
   * Initializes a fresh session acoustic identity using session entropy + circadian affinity + mode.
   * When `lockToFallbackKey` is true, snaps strictly to the legacy 0..3 key index.
   */
  initSession(opts: {
    mode: MentalMode;
    fallbackKeyIndex: number;
    lockToFallbackKey?: boolean;
    seed?: number;
    circadianPhase?: CircadianPhase;
  }): KeyContextSnapshot {
    this.mode = opts.mode;
    this.sessionSeed = opts.seed ?? createSessionEntropySeed();
    this.rng = new SeededRng(this.sessionSeed);
    this.keyLockedToLegacy = Boolean(opts.lockToFallbackKey);

    if (this.keyLockedToLegacy) {
      this.applyLegacyKeyIndex(opts.fallbackKeyIndex);
    } else {
      const phase = opts.circadianPhase ?? getCircadianPhase();
      // Choose from all 12 chromatic keys with full uniform entropy
      this.tonicPc = this.rng.int(0, 11);
      this.modalFamily = this.chooseModalFamily(opts.mode, phase);
    }

    this.resetProgressionState();
    return this.getKeyContext();
  }

  /**
   * Honors an explicit user click on Cm / Dm / Fmaj / Gm inside The Lab.
   */
  lockToLegacyKeyIndex(keyIndex: number): KeyContextSnapshot {
    this.keyLockedToLegacy = true;
    this.applyLegacyKeyIndex(keyIndex);
    this.resetProgressionState();
    return this.getKeyContext();
  }

  /**
   * Jumps immediately into a genuinely fresh harmonic world (new chromatic key + modal family + phrase).
   */
  jumpToFreshWorld(mode?: MentalMode): KeyContextSnapshot {
    if (mode) this.mode = mode;
    this.sessionSeed = createSessionEntropySeed();
    this.rng = new SeededRng(this.sessionSeed);

    if (!this.keyLockedToLegacy) {
      // Pick a distinct chromatic key at least 2 semitones away for unmistakable freshness
      const prevPc = this.tonicPc;
      const candidates = [2, 3, 4, 5, 7, 8, 9, 10];
      const delta = this.rng.pick(candidates);
      this.tonicPc = (prevPc + delta) % 12;

      const phase = getCircadianPhase();
      const prevFamily = this.modalFamily;
      let nextFamily = this.chooseModalFamily(this.mode, phase);
      if (nextFamily === prevFamily && this.rng.next() < 0.72) {
        const all: readonly ModalFamily[] = [
          'velvet-minor',
          'dorian-warmth',
          'lydian-major',
          'quartal-drift',
        ];
        const others = all.filter((f) => f !== prevFamily);
        nextFamily = this.rng.pick(others);
      }
      this.modalFamily = nextFamily;
    }

    this.resetProgressionState();
    return this.getKeyContext();
  }

  /**
   * Advances one harmonic step (1 bar in Lo-Fi, or 1 slow harmonic shift in Ambient).
   * Plays cohesive A / A' / B / A song phrases over a 4.5–7.0 minute movement before smoothly
   * pivot-chord modulating into a neighboring key with a fresh home theme.
   */
  advanceStep(stepDurationSec = 3.24): {
    chord: GenerativeChord;
    nextChord: GenerativeChord;
    modulated: boolean;
  } {
    let modulated = false;
    this.totalSteps++;
    this.stepInPhrase++;
    this.elapsedSinceModulationSec += clamp(stepDurationSec, 1, 40);

    // Advance into the previously previewed chord so bass pickups always landed cleanly!
    this.currentStepPlan = this.nextStepPlan;
    this.currentChord = this.buildChordFromPlan(this.currentStepPlan, false);

    // At phrase boundary: either modulate cleanly after 4.5-7.0 min, or choose next A / A' / B phrase
    if (this.stepInPhrase >= this.phraseLength) {
      this.stepInPhrase = 0;
      this.phrasesInMovement++;

      if (
        !this.keyLockedToLegacy &&
        this.elapsedSinceModulationSec >= this.modulationTargetSec
      ) {
        modulated = this.tryPivotModulation();
      } else {
        this.activePhrasePlan = this.planNextPhrase();
        this.phraseLength = this.activePhrasePlan.length;
      }
    }

    // Preview next chord for bass approach notes & melodic anticipation
    const nextIdx = this.stepInPhrase + 1;
    if (nextIdx < this.activePhrasePlan.length) {
      this.nextStepPlan = this.activePhrasePlan[nextIdx];
    } else {
      // Peek cleanly into the opening of the upcoming phrase (usually returning home to theme[0])
      this.nextStepPlan =
        this.homeTheme[0] ?? {
          templateId: this.pickNextTemplateId(
            this.currentStepPlan.templateId,
            nextIdx,
            this.phraseLength
          ),
        };
    }
    this.nextChord = this.buildChordFromPlan(this.nextStepPlan, true);

    return {
      chord: this.currentChord,
      nextChord: this.nextChord,
      modulated,
    };
  }

  /**
   * Computes a musical chromatic or diatonic upright bass approach note leading into `targetBassMidi`.
   */
  computeBassApproachMidi(currentBassMidi: number, targetBassMidi: number): number {
    if (currentBassMidi === targetBassMidi) {
      // Gentle fifth bounce when holding a pedal chord
      const fifth = currentBassMidi + 7 <= 48 ? currentBassMidi + 7 : currentBassMidi - 5;
      return fifth;
    }
    const r = this.rng.next();
    if (r < 0.48) {
      // Classic jazz chromatic half-step approach from below or above
      const dir = currentBassMidi < targetBassMidi ? -1 : 1;
      return clamp(targetBassMidi + dir, 31, 48);
    }
    if (r < 0.8) {
      // Dominant fifth leading cleanly into target root
      const fifthUp = targetBassMidi + 7;
      const fifthDown = targetBassMidi - 5;
      return fifthDown >= 31 && this.rng.next() < 0.55 ? fifthDown : clamp(fifthUp, 31, 48);
    }
    // Diatonic whole-step approach
    const dir = currentBassMidi < targetBassMidi ? -2 : 2;
    return clamp(targetBassMidi + dir, 31, 48);
  }

  private applyLegacyKeyIndex(keyIndex: number): void {
    const keyDef = getKeyDefinition(normalizeKeyIndex(keyIndex));
    this.tonicPc = ((keyDef.rootMidi % 12) + 12) % 12;
    // Key 2 is F major; Keys 0, 1, 3 are minor
    this.modalFamily = normalizeKeyIndex(keyIndex) === 2 ? 'lydian-major' : 'velvet-minor';
  }

  private chooseModalFamily(mode: MentalMode, phase: CircadianPhase): ModalFamily {
    const weights: Record<ModalFamily, number> = {
      'velvet-minor': 1.0,
      'dorian-warmth': 1.0,
      'lydian-major': 0.85,
      'quartal-drift': 0.85,
    };

    // Circadian harmonic affinity: brighter open modes during Dawn/Day, deeper velvet/quartal at Golden/Moonlit
    if (phase === 'dawn') {
      weights['lydian-major'] *= 1.5;
      weights['dorian-warmth'] *= 1.3;
      weights['quartal-drift'] *= 1.1;
    } else if (phase === 'day') {
      weights['lydian-major'] *= 1.45;
      weights['dorian-warmth'] *= 1.4;
      weights['velvet-minor'] *= 0.85;
    } else if (phase === 'golden') {
      weights['dorian-warmth'] *= 1.35;
      weights['velvet-minor'] *= 1.3;
      weights['lydian-major'] *= 1.05;
      weights['quartal-drift'] *= 0.85;
    } else {
      // moonlit
      weights['velvet-minor'] *= 1.5;
      weights['quartal-drift'] *= 1.3;
      weights['lydian-major'] *= 0.55;
    }

    // Mental mode affinity
    if (mode === 'relax') {
      weights['quartal-drift'] *= 1.45;
      weights['velvet-minor'] *= 1.15;
      weights['lydian-major'] *= 1.15;
    } else if (mode === 'focus') {
      weights['dorian-warmth'] *= 1.4;
      weights['velvet-minor'] *= 1.25;
      weights['lydian-major'] *= 1.1;
      weights['quartal-drift'] *= 0.85;
    } else if (mode === 'adhd-beta') {
      weights['velvet-minor'] *= 1.45;
      weights['dorian-warmth'] *= 1.4;
      weights['quartal-drift'] *= 0.65;
    } else if (mode === 'adhd-gamma') {
      weights['lydian-major'] *= 1.45;
      weights['dorian-warmth'] *= 1.35;
      weights['quartal-drift'] *= 0.9;
    }

    return this.rng.weightedPick<ModalFamily>([
      ['velvet-minor', weights['velvet-minor']],
      ['dorian-warmth', weights['dorian-warmth']],
      ['lydian-major', weights['lydian-major']],
      ['quartal-drift', weights['quartal-drift']],
    ]);
  }

  private resetProgressionState(): void {
    this.prevLofiVoicing = null;
    this.prevAmbientVoicing = null;
    this.stepInPhrase = 0;
    this.elapsedSinceModulationSec = 0;
    this.modulationTargetSec = this.rng.range(270, 420); // 4.5 - 7.0 minutes per settled movement
    this.phrasesInMovement = 0;
    this.consecutiveBridgePhrases = 0;

    this.homeTheme = this.composeHomeTheme();
    this.activePhrasePlan = this.homeTheme.map((s) => ({ ...s }));
    this.phraseLength = this.activePhrasePlan.length;

    this.currentStepPlan = this.activePhrasePlan[0];
    this.currentChord = this.buildChordFromPlan(this.currentStepPlan, false);
    this.nextStepPlan =
      this.activePhrasePlan[1] ?? {
        templateId: this.pickNextTemplateId(this.currentStepPlan.templateId, 1, this.phraseLength),
      };
    this.nextChord = this.buildChordFromPlan(this.nextStepPlan, true);
  }

  /**
   * Composes a signature 4-bar or 6-bar Home Theme (Section A) for the current movement.
   * ~44% of movements choose an iconic stepwise slash-chord or pedal-point progression
   * (e.g. Cm9 -> Cm9/Bb -> Abmaj9 -> G9sus4, or Fmaj9 -> C9sus4/E -> Dm9 -> Bbmaj9)
   * across all 12 keys; the rest compose fresh voice-led Markov themes with breathing harmonic rhythm.
   */
  private composeHomeTheme(): PhraseStepPlan[] {
    if (this.rng.next() < 0.52) {
      const signature = this.pickSignatureSlashTheme();
      if (signature) return signature;
    }

    const spec = this.getSpec();
    const len = this.rng.next() < 0.64 ? 4 : 6;
    const startCandidates = spec.chords.filter(
      (c) => c.role === 'tonic' || c.role === 'mediant' || c.role === 'subdominant'
    );
    const start =
      this.rng.next() < 0.78
        ? spec.chords[0]
        : this.rng.pick(startCandidates.length > 0 ? startCandidates : spec.chords);

    const theme: PhraseStepPlan[] = [{ templateId: start.id }];
    const usedIds = new Set<string>([start.id]);
    let cur = start.id;

    // ~24% of 4-bar themes let the opening tonic breathe for 2 lush bars (variable harmonic rhythm!)
    const holdOpeningTonic = len === 4 && start.role === 'tonic' && this.rng.next() < 0.24;

    for (let i = 1; i < len; i++) {
      if (holdOpeningTonic && i === 1) {
        theme.push({ templateId: start.id });
        continue;
      }
      let next = this.pickNextTemplateId(cur, i, len);
      const isPingPong = i >= 2 && next === theme[i - 2].templateId;
      const needsFreshColor =
        (i <= 2 && usedIds.size < 3 && usedIds.has(next)) ||
        (i === len - 1 && usedIds.size < (len === 4 ? 3 : 4) && usedIds.has(next));

      if (next === cur || isPingPong || needsFreshColor) {
        const from = this.findTemplate(cur);
        const freshCandidates = from.transitions.filter(
          ([id]) => id !== cur && !usedIds.has(id)
        );
        if (freshCandidates.length > 0) {
          next = this.rng.weightedPick(freshCandidates);
        } else {
          const nonPingPong = from.transitions.filter(
            ([id]) => id !== cur && (i < 2 || id !== theme[i - 2].templateId)
          );
          if (nonPingPong.length > 0) {
            next = this.rng.weightedPick(nonPingPong);
          } else {
            const nonSame = from.transitions.filter(([id]) => id !== cur);
            if (nonSame.length > 0) {
              next = this.rng.weightedPick(nonSame);
            }
          }
        }
      }
      theme.push({ templateId: next });
      usedIds.add(next);
      cur = next;
    }

    // Optional 2-chords-in-1-bar turnaround on the final bar (~28%)
    this.maybeAttachTurnaroundSplit(theme);
    return theme;
  }

  private pickSignatureSlashTheme(): PhraseStepPlan[] | null {
    if (this.modalFamily === 'velvet-minor') {
      const patterns: PhraseStepPlan[][] = [
        // Classic melancholic descending slash-bass line cliché (Cm9 -> Cm9/Bb -> Abmaj9 -> G9sus4)
        [
          { templateId: 'i9' },
          { templateId: 'i9', bassOffset: 10 },
          { templateId: 'bVImaj7' },
          { templateId: 'V9' },
        ],
        // Pedal-point warmth (Cm9 -> Fm9/C -> Abmaj9 -> Bb6/9)
        [
          { templateId: 'i9' },
          { templateId: 'iv9', bassOffset: 0 },
          { templateId: 'bVImaj7' },
          { templateId: 'bVII6', beat3TemplateId: 'V9' },
        ],
        // 6-bar nostalgic Lo-Fi descent
        [
          { templateId: 'i9' },
          { templateId: 'i9', bassOffset: 10 },
          { templateId: 'bVImaj7' },
          { templateId: 'bIIImaj9' },
          { templateId: 'iv9' },
          { templateId: 'V9' },
        ],
      ];
      return this.rng.pick(patterns).map((s) => ({ ...s }));
    }

    if (this.modalFamily === 'lydian-major') {
      const patterns: PhraseStepPlan[][] = [
        // Sunlit descending bass walk (Imaj9 -> V9sus4/7 -> vi9 -> IVmaj9)
        [
          { templateId: 'Imaj9' },
          { templateId: 'V9sus4', bassOffset: 11 },
          { templateId: 'vi9' },
          { templateId: 'IVmaj9', beat3TemplateId: 'V9sus4' },
        ],
        // Nils Frahm tonic pedal halo (Imaj9 -> IVmaj9/1 -> vi9 -> V9sus4)
        [
          { templateId: 'Imaj9' },
          { templateId: 'IVmaj9', bassOffset: 0 },
          { templateId: 'vi9' },
          { templateId: 'V9sus4' },
        ],
        // Bittersweet borrowed-minor walk (Imaj9 -> iii7 -> IVmaj9 -> iv9)
        [
          { templateId: 'Imaj9' },
          { templateId: 'iii7' },
          { templateId: 'IVmaj9' },
          { templateId: 'iv9' },
        ],
      ];
      return this.rng.pick(patterns).map((s) => ({ ...s }));
    }

    if (this.modalFamily === 'dorian-warmth') {
      const patterns: PhraseStepPlan[][] = [
        // Warm Dorian pedal (i9 -> IV9/1 -> bVIImaj9 -> i9)
        [
          { templateId: 'i9' },
          { templateId: 'IV13', bassOffset: 0 },
          { templateId: 'bVIImaj9' },
          { templateId: 'ii9', beat3TemplateId: 'v9' },
        ],
        // Smooth stepwise Dorian drift (i9 -> bVIImaj9 -> IV9/3 -> v9)
        [
          { templateId: 'i9' },
          { templateId: 'bVIImaj9' },
          { templateId: 'IV13', bassOffset: 9 },
          { templateId: 'v9' },
        ],
      ];
      return this.rng.pick(patterns).map((s) => ({ ...s }));
    }

    // quartal-drift
    const patterns: PhraseStepPlan[][] = [
      [
        { templateId: 'i11' },
        { templateId: 'i11', bassOffset: 10 },
        { templateId: 'bVImaj9' },
        { templateId: 'bVII6/9' },
      ],
    ];
    return this.rng.pick(patterns).map((s) => ({ ...s }));
  }

  private maybeAttachTurnaroundSplit(plan: PhraseStepPlan[]): void {
    if (plan.length < 4 || this.rng.next() > 0.28) return;
    const last = plan[plan.length - 1];
    if (last.beat3TemplateId) return;
    const domCandidate =
      this.modalFamily === 'lydian-major'
        ? 'V9sus4'
        : this.modalFamily === 'velvet-minor'
          ? 'V9'
          : this.modalFamily === 'dorian-warmth'
            ? 'v9'
            : 'bVII6/9';
    if (last.templateId !== domCandidate) {
      last.beat3TemplateId = domCandidate;
    }
  }

  /**
   * Plans the next phrase inside a settled 5-minute movement using A / A' / B / A song form.
   */
  private planNextPhrase(): PhraseStepPlan[] {
    const theme = this.homeTheme.length >= 4 ? this.homeTheme : this.composeHomeTheme();

    let form: 'A' | 'A-var' | 'B';
    if (this.phrasesInMovement === 1) {
      form = 'A-var';
    } else if (this.phrasesInMovement === 2) {
      form = this.rng.next() < 0.65 ? 'A' : 'B';
    } else if (this.consecutiveBridgePhrases >= 1) {
      form = this.rng.next() < 0.62 ? 'A' : 'A-var';
    } else {
      const r = this.rng.next();
      form = r < 0.36 ? 'A' : r < 0.68 ? 'A-var' : 'B';
    }

    if (form === 'A') {
      this.consecutiveBridgePhrases = 0;
      return theme.map((s) => ({ ...s }));
    }

    if (form === 'A-var') {
      this.consecutiveBridgePhrases = 0;
      // Preserve opening 2-3 signature chords (including slash bass!), vary final 1-2 chord turnaround
      const out = theme.map((s) => ({ ...s }));
      const pivotIdx = Math.max(1, out.length - 2);
      out[pivotIdx] = {
        templateId: this.pickNextTemplateId(out[pivotIdx - 1].templateId, pivotIdx, out.length),
      };
      if (pivotIdx + 1 < out.length) {
        out[pivotIdx + 1] = {
          templateId: this.pickNextTemplateId(out[pivotIdx].templateId, pivotIdx + 1, out.length),
        };
      }
      this.maybeAttachTurnaroundSplit(out);
      return out;
    }

    // Section B (Bridge): fresh 4-or-6 bar Markov excursion in the same key
    this.consecutiveBridgePhrases++;
    const bridgeLen = this.rng.next() < 0.55 ? 4 : 6;
    const spec = this.getSpec();
    const bridgeStarts = spec.chords.filter(
      (c) =>
        c.id !== theme[0].templateId &&
        (c.role === 'subdominant' || c.role === 'mediant' || c.role === 'predominant')
    );
    const startId =
      bridgeStarts.length > 0
        ? this.rng.pick(bridgeStarts).id
        : this.pickNextTemplateId(theme[theme.length - 1].templateId, 0, bridgeLen);
    const bridge: PhraseStepPlan[] = [{ templateId: startId }];
    let cur = startId;
    for (let i = 1; i < bridgeLen; i++) {
      let next = this.pickNextTemplateId(cur, i, bridgeLen);
      if (next === cur || (i >= 2 && next === bridge[i - 2].templateId)) {
        const from = this.findTemplate(cur);
        const alt = from.transitions.filter(
          ([id]) => id !== cur && (i < 2 || id !== bridge[i - 2].templateId)
        );
        if (alt.length > 0) {
          next = this.rng.weightedPick(alt);
        }
      }
      cur = next;
      bridge.push({ templateId: cur });
    }
    this.maybeAttachTurnaroundSplit(bridge);
    return bridge;
  }

  private getSpec(): ModalSpec {
    return MODAL_SPECS[this.modalFamily];
  }

  private findTemplate(id: string): ChordTemplate {
    const spec = this.getSpec();
    return spec.chords.find((c) => c.id === id) ?? spec.chords[0];
  }

  private shouldUseSharps(): boolean {
    if (this.modalFamily === 'lydian-major') {
      return SHARP_MAJOR_KEYS.has(this.tonicPc);
    }
    return SHARP_MINOR_KEYS.has(this.tonicPc);
  }

  private pickNextTemplateId(
    fromId: string,
    upcomingStepInPhrase: number,
    phraseLength: number
  ): string {
    const from = this.findTemplate(fromId);
    const isPhraseResolution = upcomingStepInPhrase >= phraseLength;
    const isPenultimate = upcomingStepInPhrase === phraseLength - 1;

    // Gentle cadence gravity: penultimate favors dominant/subdominant; phrase start favors tonic or deceptive mediant
    const weighted: [string, number][] = from.transitions.map(([targetId, baseW]) => {
      const target = this.findTemplate(targetId);
      let w = baseW;

      if (isPhraseResolution) {
        if (target.role === 'tonic') w *= 2.4;
        else if (target.role === 'mediant') w *= 1.35; // lush deceptive cadence
        else if (target.role === 'borrowed') w *= 0.25;
      } else if (isPenultimate) {
        if (target.role === 'dominant' || target.role === 'subdominant') w *= 1.85;
        if (target.role === 'borrowed') w *= 1.35;
      } else {
        // Mid-phrase prefers motion away from immediate tonic repetition
        if (target.id === fromId) w *= 0.2;
      }
      return [targetId, w];
    });

    // ~14% chance on mid-phrase tonic/mediant to sustain a warm 2-bar harmonic breath
    if (
      !isPhraseResolution &&
      !isPenultimate &&
      (from.role === 'tonic' || from.role === 'mediant') &&
      this.rng.next() < 0.14
    ) {
      return fromId;
    }

    return this.rng.weightedPick(weighted);
  }

  /**
   * Smoothly pivots to a circle-of-fifths or relative major/minor neighbor key using the
   * current chord's root as the harmonic bridge, so modulation feels seamless and organic.
   */
  private tryPivotModulation(): boolean {
    // Neighbor intervals: +5 (fourth / subdominant), +7 (fifth / dominant), +3 / -3 (relative maj/min)
    const moves: readonly { delta: number; nextFamily: ModalFamily }[] =
      this.modalFamily === 'lydian-major'
        ? [
            { delta: 9, nextFamily: 'velvet-minor' }, // relative minor
            { delta: 5, nextFamily: 'lydian-major' }, // subdominant fourth
            { delta: 7, nextFamily: 'dorian-warmth' }, // dominant Dorian warmth
            { delta: 2, nextFamily: 'dorian-warmth' }, // ii Dorian
          ]
        : [
            { delta: 3, nextFamily: 'lydian-major' }, // relative major
            { delta: 5, nextFamily: 'velvet-minor' }, // subdominant minor (iv -> i)
            { delta: 7, nextFamily: 'dorian-warmth' }, // dominant Dorian
            { delta: 10, nextFamily: 'quartal-drift' }, // bVII modal drift
          ];

    const choice = this.rng.pick(moves);
    this.tonicPc = (this.tonicPc + choice.delta) % 12;
    this.modalFamily = choice.nextFamily;
    this.elapsedSinceModulationSec = 0;
    this.modulationTargetSec = this.rng.range(270, 420); // Next settled 4.5-7.0 min movement
    this.phrasesInMovement = 0;
    this.consecutiveBridgePhrases = 0;

    // Compose a fresh Home Theme anchored smoothly in the new key
    this.homeTheme = this.composeHomeTheme();
    this.activePhrasePlan = this.homeTheme.map((s) => ({ ...s }));
    this.phraseLength = this.activePhrasePlan.length;
    this.currentStepPlan = this.activePhrasePlan[0];
    return true;
  }

  private buildChordFromPlan(plan: PhraseStepPlan, isPreview: boolean): GenerativeChord {
    const primary = this.buildChord(
      this.findTemplate(plan.templateId),
      isPreview,
      plan.bassOffset
    );
    if (plan.beat3TemplateId) {
      primary.beat3Chord = this.buildChord(
        this.findTemplate(plan.beat3TemplateId),
        true
      );
    }
    return primary;
  }

  private buildChord(
    template: ChordTemplate,
    isPreview: boolean,
    bassOffsetOverride?: number
  ): GenerativeChord {
    const spec = this.getSpec();
    const rootPc = (this.tonicPc + template.rootOffset) % 12;
    const bassPc =
      bassOffsetOverride !== undefined
        ? (this.tonicPc + bassOffsetOverride) % 12
        : rootPc;
    const useSharps = this.shouldUseSharps();
    const baseName = `${pcToName(rootPc, useSharps)}${template.suffix}`;
    const name = bassPc !== rootPc ? `${baseName}/${pcToName(bassPc, useSharps)}` : baseName;

    const lofiVoicing = voiceLeadChord(
      rootPc,
      template.lofiIntervals,
      this.prevLofiVoicing,
      46,
      70,
      0
    );
    const ambientVoicing = voiceLeadChord(
      rootPc,
      template.ambientIntervals,
      this.prevAmbientVoicing,
      45,
      69,
      1
    );

    if (!isPreview) {
      this.prevLofiVoicing = lofiVoicing;
      this.prevAmbientVoicing = ambientVoicing;
    }

    const guideTonesPc = uniqueSorted(
      template.guideIntervals.map((iv) => (rootPc + iv) % 12)
    );
    const keyScalePcs = spec.scale.map((s) => (this.tonicPc + s) % 12);
    const chordScalePc = uniqueSorted([...keyScalePcs, ...guideTonesPc]);

    return {
      name,
      rootPc,
      rootMidi: tonicRootMidi(rootPc),
      bassMidi: bassMidiForPc(bassPc),
      lofiVoicing,
      ambientVoicing,
      guideTonesPc,
      chordScalePc,
      role: template.role,
    };
  }
}
