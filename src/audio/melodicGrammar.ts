import type { GenerativeChord } from './generativeHarmony';
import { clamp } from './utils';

export interface ComposedLeadEvent {
  /** 16th-note step inside a 2-bar (32-step) phrase (0..31) */
  step: number;
  /** Target MIDI note in lyrical right-hand register (60..78) */
  midi: number;
  /** Optional expressive grace note MIDI 1 scale step below (~22ms before main note) */
  graceMidi?: number;
  /** Hold length in 16th notes (pre-clipped cleanly before chord/bar boundaries) */
  durSteps: number;
  /** Expressive phrase velocity (0.26..0.54) following human crescendo -> apex -> sigh arch */
  vel: number;
}

export interface ComposedPhrase {
  events: ComposedLeadEvent[];
  /** Whether this phrase is a statement/return of the song's signature Leitmotif */
  isLeitmotif: boolean;
  /** Whether this phrase should be whispered an octave higher on soft-mallet Vibraphone */
  preferShimmerVoice: boolean;
  /** Last 2-3 pitch classes & ending contour for conversational Vibraphone tail echo */
  tailPitches: number[];
}

interface PhrasingIdiom {
  id: string;
  /** 16th-note step positions inside a 2-bar (32-step) window */
  steps: readonly number[];
  /** Preferred hold lengths (16th notes) */
  durs: readonly number[];
  /**
   * Relative contour shape in scale-step offsets from the phrase anchor.
   * Crafted using Leonard Meyer's Gap-Fill Law (expressive leap followed by gentle stepwise fill)
   * and singable jazz/chillhop phrasing arches.
   */
  contour: readonly number[];
  /** Human phrase dynamics (quiet entry -> warm apex -> soft sigh landing) */
  dynamics: readonly number[];
  /** Indices where a crisp jazz grace-note flick feels idiomatic */
  graceIndices: readonly number[];
}

/**
 * 16 curated timeless human rhythmic & contour phrasing idioms (Nujabes, Bill Evans, Nils Frahm,
 * Miyazaki/Hisaishi chill minimalism). Never fixed melodies — instantiated live onto whatever
 * 12-key chromatic harmony, slash-chord progression, and Song Leitmotif is currently playing.
 */
const PHRASING_IDIOMS: readonly PhrasingIdiom[] = [
  // 1. Classic Meyer Gap-Fill Arch (leap up into beat 3, gentle stepwise exhale across bar 2)
  {
    id: 'gap-fill-arch',
    steps: [4, 8, 12, 18, 22],
    durs: [3, 4, 4, 3, 7],
    contour: [0, 3, 2, 1, 0],
    dynamics: [0.36, 0.48, 0.43, 0.37, 0.33],
    graceIndices: [1],
  },
  // 2. Wistful Dotted-Quarter Sigh (wide open studio air, cozy Lo-Fi classic)
  {
    id: 'dotted-sigh',
    steps: [6, 10, 18, 24],
    durs: [4, 5, 5, 6],
    contour: [0, 2, 1, -1],
    dynamics: [0.35, 0.47, 0.41, 0.33],
    graceIndices: [1],
  },
  // 3. Intimate Nils Frahm 3-Note Question (minimalist, tender, high negative space)
  {
    id: 'frahm-question',
    steps: [4, 12, 22],
    durs: [5, 4, 8],
    contour: [0, 2, 3],
    dynamics: [0.34, 0.44, 0.38],
    graceIndices: [1],
  },
  // 4. Syncopated Pickup into Bar 2 (Bill Evans anticipation landing cleanly on bar 2)
  {
    id: 'evans-pickup',
    steps: [6, 10, 14, 18, 24],
    durs: [3, 3, 2, 5, 6],
    contour: [0, 1, 3, 2, 0],
    dynamics: [0.34, 0.4, 0.46, 0.44, 0.34],
    graceIndices: [2],
  },
  // 5. Late-Night Rain Cascade (gentle downward sigh after soft apex)
  {
    id: 'rain-cascade',
    steps: [2, 6, 10, 16, 22],
    durs: [3, 3, 4, 4, 7],
    contour: [3, 2, 0, 1, -1],
    dynamics: [0.43, 0.4, 0.36, 0.42, 0.32],
    graceIndices: [0, 3],
  },
  // 6. Tender Call & Whisper (2-note call in bar 1, calm breath, 2-note answer in bar 2)
  {
    id: 'call-whisper',
    steps: [4, 8, 20, 24],
    durs: [3, 5, 3, 7],
    contour: [0, 2, 1, 0],
    dynamics: [0.36, 0.46, 0.38, 0.33],
    graceIndices: [1],
  },
  // 7. Sunlit Rising Bloom (luminous upward motion settling softly on the 9th)
  {
    id: 'sunlit-bloom',
    steps: [2, 8, 12, 20],
    durs: [4, 3, 4, 8],
    contour: [-1, 0, 2, 3],
    dynamics: [0.33, 0.4, 0.47, 0.4],
    graceIndices: [2],
  },
  // 8. Nujabes 5-Note Soul Groove (syncopated 16th-note lilt, warm landing)
  {
    id: 'soul-lilt',
    steps: [2, 5, 8, 18, 22],
    durs: [2, 2, 5, 3, 7],
    contour: [0, 1, 3, 2, 1],
    dynamics: [0.34, 0.39, 0.48, 0.41, 0.35],
    graceIndices: [2],
  },
  // 9. Miyazaki Floating Fifth (expressive leap of a fifth/fourth then tender step back)
  {
    id: 'floating-fifth',
    steps: [4, 10, 18, 24],
    durs: [4, 4, 4, 7],
    contour: [0, 4, 3, 2],
    dynamics: [0.35, 0.49, 0.42, 0.34],
    graceIndices: [1],
  },
  // 10. Quiet Nocturne Turnaround (starts gently on beat 2-and, blooms into bar 2)
  {
    id: 'nocturne-turn',
    steps: [6, 12, 16, 20, 24],
    durs: [4, 3, 3, 3, 6],
    contour: [1, 2, 0, -1, 0],
    dynamics: [0.35, 0.44, 0.42, 0.37, 0.33],
    graceIndices: [1],
  },
  // 11. Minimalist Two-Note Bell Sigh (spacious focus breathing)
  {
    id: 'bell-sigh',
    steps: [8, 20, 24],
    durs: [6, 3, 7],
    contour: [2, 1, 0],
    dynamics: [0.43, 0.39, 0.33],
    graceIndices: [0],
  },
  // 12. Warm Stepping Arch (balanced 4-note curve with expressive peak on beat 1 of bar 2)
  {
    id: 'stepping-arch',
    steps: [4, 10, 16, 22],
    durs: [4, 4, 5, 7],
    contour: [0, 1, 3, 1],
    dynamics: [0.35, 0.41, 0.48, 0.34],
    graceIndices: [2],
  },
  // 13. Late-Bar Echo Motif (enters softly in second half of bar 1, resolves warmly in bar 2)
  {
    id: 'late-echo',
    steps: [8, 11, 18, 22],
    durs: [2, 4, 3, 8],
    contour: [0, 2, 3, 1],
    dynamics: [0.35, 0.44, 0.47, 0.34],
    graceIndices: [2],
  },
  // 14. Velvet Pendulum (gentle rocking oscillation around chord 3rd/9th)
  {
    id: 'velvet-pendulum',
    steps: [2, 6, 12, 18, 24],
    durs: [3, 4, 3, 4, 6],
    contour: [1, 0, 2, 1, 0],
    dynamics: [0.38, 0.35, 0.46, 0.4, 0.33],
    graceIndices: [2],
  },
  // 15. Bittersweet Descent (high sigh floating down through guide tones)
  {
    id: 'bittersweet-descent',
    steps: [4, 8, 16, 20, 24],
    durs: [3, 5, 3, 3, 6],
    contour: [3, 2, 2, 1, 0],
    dynamics: [0.45, 0.41, 0.43, 0.38, 0.32],
    graceIndices: [0],
  },
  // 16. Open Horizon (airy 4-note statement across full 2 bars)
  {
    id: 'open-horizon',
    steps: [2, 10, 18, 26],
    durs: [5, 5, 5, 5],
    contour: [0, 2, 4, 2],
    dynamics: [0.35, 0.43, 0.48, 0.35],
    graceIndices: [2],
  },
];

function buildSortedScaleLadder(
  pitchClasses: readonly number[],
  minMidi: number,
  maxMidi: number
): number[] {
  const pcSet = new Set(pitchClasses.map((pc) => ((pc % 12) + 12) % 12));
  const out: number[] = [];
  for (let m = minMidi; m <= maxMidi; m++) {
    if (pcSet.has(m % 12)) out.push(m);
  }
  return out.length >= 6 ? out : [60, 62, 64, 65, 67, 69, 71, 72];
}

function nearestInPitchClasses(
  targetMidi: number,
  pitchClasses: readonly number[],
  minMidi: number,
  maxMidi: number
): number {
  const pcSet = new Set(pitchClasses.map((pc) => ((pc % 12) + 12) % 12));
  let best = clamp(targetMidi, minMidi, maxMidi);
  let bestDist = 999;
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

function stepBelowInScale(midi: number, scalePcs: readonly number[], minMidi: number): number {
  const pcSet = new Set(scalePcs.map((pc) => ((pc % 12) + 12) % 12));
  for (let m = midi - 1; m >= minMidi; m--) {
    if (pcSet.has(m % 12)) return m;
  }
  return Math.max(minMidi, midi - 2);
}

/**
 * Song-Level Leitmotif & Human Phrasing Composer (Phase 6).
 *
 * Each 4.5-7 minute song owns ONE signature Leitmotif (chosen from 16 curated human phrasing
 * idioms + Gap-Fill contour fingerprint). Across the movement, the composer weaves:
 * - Statement (A): introduces the song's signature motif warmly
 * - Consequent Answer (A'): shares rhythmic DNA & resolves cleanly onto root/3rd/5th
 * - Reharmonized Return: brings back the exact Leitmotif over contrasting chords or as a
 *   delicate octave-up Vibraphone whisper
 * - Fresh Secondary Episode: occasional contrasting idiom so the song stays alive
 */
export class SongMelodicComposer {
  private primaryIdiom: PhrasingIdiom;
  private secondaryIdiom: PhrasingIdiom;
  private anchorBiasMidi = 67; // Warm G4-area center inside [60..76]
  private invertPrimary = false;
  private phrasesPlayedInSong = 0;
  private awaitingConsequent = false;
  private lastAnchorMidi = 67;

  constructor() {
    this.primaryIdiom = PHRASING_IDIOMS[0];
    this.secondaryIdiom = PHRASING_IDIOMS[1];
    this.startNewSong();
  }

  /**
   * Invents a fresh signature Leitmotif identity whenever a new song / key movement begins.
   */
  startNewSong(): void {
    const idxA = Math.floor(Math.random() * PHRASING_IDIOMS.length);
    let idxB = Math.floor(Math.random() * PHRASING_IDIOMS.length);
    if (idxB === idxA) idxB = (idxA + 3) % PHRASING_IDIOMS.length;

    this.primaryIdiom = PHRASING_IDIOMS[idxA];
    this.secondaryIdiom = PHRASING_IDIOMS[idxB];
    this.anchorBiasMidi = 64 + Math.floor(Math.random() * 6); // E4..A4 warm melodic center
    this.invertPrimary = Math.random() < 0.25;
    this.phrasesPlayedInSong = 0;
    this.awaitingConsequent = false;
    this.lastAnchorMidi = this.anchorBiasMidi;
  }

  /**
   * Composes a 2-bar (32-step) human-phrased melody locked cleanly to `chord0` (bar 0, plus
   * optional `chord0.beat3Chord` on steps 8..15) and `chord1` (bar 1, plus optional `beat3Chord`).
   */
  composeNextPhrase(
    chord0: GenerativeChord,
    chord1: GenerativeChord
  ): ComposedPhrase {
    const minMidi = 60; // C4
    const maxMidi = 76; // E5

    // Decide phrase role inside the 5-minute song's emotional arc
    let useLeitmotif = true;
    let isConsequent = false;
    let preferShimmerVoice = false;

    if (this.phrasesPlayedInSong === 0) {
      // Establish the song's signature Leitmotif right away
      useLeitmotif = true;
      this.awaitingConsequent = true;
    } else if (this.awaitingConsequent) {
      // Answer the Leitmotif with a resolving consequent sharing its rhythmic DNA
      useLeitmotif = true;
      isConsequent = true;
      this.awaitingConsequent = false;
    } else {
      const r = Math.random();
      if (r < 0.42) {
        // Reharmonized Return of the song's signature Leitmotif!
        useLeitmotif = true;
        preferShimmerVoice = this.phrasesPlayedInSong >= 3 && Math.random() < 0.34;
        this.awaitingConsequent = Math.random() < 0.62;
      } else if (r < 0.72) {
        // Complementary Secondary Episode (keeps song breathing without tiring the hook)
        useLeitmotif = false;
        this.awaitingConsequent = false;
      } else {
        // Fresh spontaneous idiom variation
        this.secondaryIdiom =
          PHRASING_IDIOMS[Math.floor(Math.random() * PHRASING_IDIOMS.length)];
        useLeitmotif = false;
        this.awaitingConsequent = false;
      }
    }

    this.phrasesPlayedInSong++;
    const idiom = useLeitmotif ? this.primaryIdiom : this.secondaryIdiom;

    const getActiveChordAtStep = (step: number): GenerativeChord => {
      if (step < 16) {
        return step >= 8 && chord0.beat3Chord ? chord0.beat3Chord : chord0;
      }
      return step >= 24 && chord1.beat3Chord ? chord1.beat3Chord : chord1;
    };

    // Determine next chord-change boundary after `step` so notes lift cleanly with zero clash
    const getNextBoundaryStep = (step: number): number => {
      if (step < 8 && chord0.beat3Chord) return 8;
      if (step < 16) return 16;
      if (step < 24 && chord1.beat3Chord) return 24;
      return 31;
    };

    const firstChord = getActiveChordAtStep(idiom.steps[0]);
    const anchorTarget = isConsequent
      ? clamp(this.lastAnchorMidi - 1 + Math.floor(Math.random() * 3), 63, 72)
      : this.anchorBiasMidi;
    const anchorMidi = nearestInPitchClasses(
      anchorTarget,
      firstChord.guideTonesPc.slice(0, 3),
      minMidi + 2,
      maxMidi - 4
    );
    this.lastAnchorMidi = anchorMidi;

    const events: ComposedLeadEvent[] = [];
    const flip = useLeitmotif && this.invertPrimary ? -1 : 1;
    let prevMidi = anchorMidi;

    for (let i = 0; i < idiom.steps.length; i++) {
      const step = idiom.steps[i];
      const activeChord = getActiveChordAtStep(step);
      const isLast = i === idiom.steps.length - 1;
      const isStrong = step % 4 === 0 || step % 4 === 2 || isLast;

      // Build current chord's scale ladder and find closest index to anchorMidi
      const ladder = buildSortedScaleLadder(activeChord.chordScalePc, minMidi, maxMidi);
      let anchorIdx = 0;
      let bestAnchorDist = 999;
      for (let k = 0; k < ladder.length; k++) {
        const d = Math.abs(ladder[k] - anchorMidi);
        if (d < bestAnchorDist) {
          bestAnchorDist = d;
          anchorIdx = k;
        }
      }

      const rawOffset = idiom.contour[i] * flip;
      // On consequent answers, bend the final 1-2 notes smoothly down toward tonic/3rd/5th resolution
      let targetMidi: number;
      if (isLast && isConsequent) {
        const resolvePcs = [
          activeChord.rootPc,
          activeChord.guideTonesPc[0] ?? activeChord.rootPc,
          activeChord.guideTonesPc[3] ?? activeChord.rootPc,
        ];
        targetMidi = nearestInPitchClasses(
          clamp(prevMidi - 2, minMidi, maxMidi - 2),
          resolvePcs,
          minMidi,
          maxMidi
        );
      } else {
        const ladderIdx = clamp(anchorIdx + rawOffset, 0, ladder.length - 1);
        const contourMidi = ladder[ladderIdx];
        if (isStrong) {
          // Snap strong beats to the closest chord guide tone (3rd, 7th, 9th, 5th) for lush harmony
          targetMidi = nearestInPitchClasses(
            contourMidi,
            activeChord.guideTonesPc,
            minMidi,
            maxMidi
          );
        } else {
          targetMidi = contourMidi;
        }
      }

      // Avoid unintentional unison stutter unless rhythmically separated by >= 6 steps
      if (i > 0 && targetMidi === prevMidi && step - idiom.steps[i - 1] < 6) {
        const nudge = targetMidi <= 66 ? 2 : -2;
        targetMidi = nearestInPitchClasses(
          clamp(targetMidi + nudge, minMidi, maxMidi),
          isStrong ? activeChord.guideTonesPc : activeChord.chordScalePc,
          minMidi,
          maxMidi
        );
      }

      // Clip hold duration cleanly before the next chord/barline boundary so melody never bleeds
      const boundary = getNextBoundaryStep(step);
      const maxCleanSteps = Math.max(1.5, boundary - step - 0.6);
      const durSteps = Math.min(idiom.durs[i], maxCleanSteps);

      // Expressive velocity: slight organic warmth (+/- 6%) around the idiom's dynamic arch
      const baseDyn = idiom.dynamics[i];
      const vel = clamp(
        baseDyn * (isConsequent && isLast ? 0.9 : 1.0) * (0.94 + Math.random() * 0.12),
        0.28,
        0.54
      );

      const wantsGrace =
        idiom.graceIndices.includes(i) &&
        !isLast &&
        step >= 2 &&
        Math.random() < (useLeitmotif ? 0.65 : 0.42);

      events.push({
        step,
        midi: targetMidi,
        graceMidi: wantsGrace
          ? stepBelowInScale(targetMidi, activeChord.chordScalePc, minMidi - 2)
          : undefined,
        durSteps,
        vel,
      });

      prevMidi = targetMidi;
    }

    const tailPitches = events.slice(-Math.min(2, events.length)).map((e) => e.midi);

    return {
      events,
      isLeitmotif: useLeitmotif,
      preferShimmerVoice,
      tailPitches,
    };
  }
}
