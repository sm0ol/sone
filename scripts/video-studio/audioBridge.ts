/**
 * Sone Video Studio audio bridge (runs inside headless Chrome).
 *
 * render-video.mjs bundles this file with esbuild (same pattern as
 * scripts/audio-eval/offlineHarness.ts) and serves it from a local HTTP
 * server. Each page load renders ONE chunk of real Sone audio in an
 * OfflineAudioContext, with the same master topology as the app:
 *
 *   AmbientSynth + LofiSynth -> NeuralDspRack -> music bus ┐
 *   BinauralEngine ─────────────────────────────────────────┼-> master -> MasterComfortStage -> limiter
 *   NoiseMixer (procedural + sampled atmospheres) ─> noise ┘
 *
 * The chunk is posted back as interleaved stereo s16le PCM together with
 * its 24 Hz RMS envelope (one value per video frame). render-video.mjs
 * stitches chunks with equal-power overlaps, so Chrome never holds more
 * than one chunk (<= 5 minutes) in memory, even for 10-hour renders.
 */
import { AmbientSynth } from '../../src/audio/ambientSynth';
import { BinauralEngine } from '../../src/audio/binaural';
import { LofiSynth } from '../../src/audio/lofiSynth';
import { MasterComfortStage } from '../../src/audio/masterComfort';
import { NeuralDspRack } from '../../src/audio/neuralDsp';
import { NoiseMixer } from '../../src/audio/noiseMixer';
import { SampleLoader } from '../../src/audio/sampleLoader';
import { clamp, getKeyDefinition } from '../../src/audio/utils';
import { SEO_ROUTES } from '../../src/routes/seoRoutes';
import {
  DEFAULT_NOISE_TONE,
  MODE_PRESETS,
  type AudioMixConfig,
  type NoiseMixerConfig,
} from '../../src/types/audio';

export type StudioPresetId = 'brown-noise' | 'steady' | 'pulse' | 'lucid' | 'drift' | 'rain';

export interface AudioChunkJob {
  jobId: string;
  preset: StudioPresetId;
  /** Chunk length in seconds (includes any pre-roll the stitcher discards). */
  durationSec: number;
  /** Exact chunk length in samples (avoids float rounding at chunk seams). */
  lengthSamples: number;
  sampleRate: number;
  /** Global start of this chunk in the full render, in seconds. */
  globalStartSec: number;
  /** Drives MasterComfortStage's multi-hour warming curve. */
  simulatedElapsedHours: number;
  /** Envelope rate in Hz (one RMS value per video frame). */
  envelopeHz: number;
}

declare global {
  interface Window {
    __SONE_AUDIO_JOB__?: AudioChunkJob;
  }
}

/** Builds the exact AudioMixConfig that the matching sone.audio page uses. */
export function buildPresetConfig(preset: StudioPresetId): AudioMixConfig {
  const fromRoute = (slug: string): AudioMixConfig => {
    const route = SEO_ROUTES.find((r) => r.slug === slug);
    if (!route) throw new Error(`Missing SEO route ${slug}`);
    const base = structuredClone(MODE_PRESETS[route.preset.mode]);
    for (const [key, value] of Object.entries(route.preset.atmospheres ?? {})) {
      base.noise[key as keyof NoiseMixerConfig] = value as number;
    }
    return base;
  };

  switch (preset) {
    case 'brown-noise':
      return fromRoute('/brown-noise');
    case 'rain':
      return fromRoute('/rain');
    case 'steady':
      return structuredClone(MODE_PRESETS.focus);
    case 'pulse':
      return structuredClone(MODE_PRESETS['adhd-beta']);
    case 'lucid':
      return structuredClone(MODE_PRESETS['adhd-gamma']);
    case 'drift':
      return structuredClone(MODE_PRESETS.relax);
    default:
      throw new Error(`Unknown preset: ${String(preset)}`);
  }
}

/**
 * Export safety: OfflineAudioContext keeps float peaks above 1.0 (the Pure
 * brown-noise preset reaches them), which a plain int16 clamp would flat-top.
 * A fixed soft knee above -1 dBFS rounds only those rare peaks. It is
 * memoryless, so overlapping chunks stay identical at every seam.
 */
const KNEE = 0.891; // -1 dBFS
function softLimit(x: number): number {
  const a = Math.abs(x);
  if (a <= KNEE) return x;
  const room = 0.999 - KNEE;
  return Math.sign(x) * (KNEE + room * Math.tanh((a - KNEE) / room));
}

function toInterleavedS16(buffer: AudioBuffer): ArrayBuffer {
  const length = buffer.length;
  const chL = buffer.getChannelData(0);
  const chR = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : chL;
  const out = new Int16Array(length * 2);
  for (let i = 0; i < length; i++) {
    const l = softLimit(chL[i]);
    const r = softLimit(chR[i]);
    out[i * 2] = l < 0 ? Math.round(l * 32768) : Math.round(l * 32767);
    out[i * 2 + 1] = r < 0 ? Math.round(r * 32768) : Math.round(r * 32767);
  }
  return out.buffer;
}

/** Raw (unsmoothed) mono RMS per 1/envelopeHz window. render-video.mjs smooths it. */
export function computeRmsEnvelope(buffer: AudioBuffer, envelopeHz: number): Float32Array {
  const chL = buffer.getChannelData(0);
  const chR = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : chL;
  const hop = buffer.sampleRate / envelopeHz;
  const frames = Math.floor(buffer.length / hop);
  const env = new Float32Array(frames);
  for (let f = 0; f < frames; f++) {
    const start = Math.round(f * hop);
    const end = Math.min(buffer.length, Math.round((f + 1) * hop));
    let sum = 0;
    for (let i = start; i < end; i++) {
      const m = 0.5 * (chL[i] + chR[i]);
      sum += m * m;
    }
    env[f] = Math.sqrt(sum / Math.max(1, end - start));
  }
  return env;
}

async function renderChunk(job: AudioChunkJob): Promise<AudioBuffer> {
  const config = buildPresetConfig(job.preset);
  const sampleRate = job.sampleRate;
  const totalSamples = job.lengthSamples;
  const ctx = new OfflineAudioContext(2, totalSamples, sampleRate);
  const audioCtx = ctx as unknown as AudioContext;

  const makeBus = () => {
    const g = ctx.createGain();
    g.channelCount = 2;
    g.channelCountMode = 'explicit';
    return g;
  };
  const musicSumGain = makeBus();
  const musicBusGain = makeBus();
  const noiseBusGain = makeBus();
  const mixMasterGain = makeBus();

  const limiter = ctx.createDynamicsCompressor();
  limiter.threshold.value = -1.5;
  limiter.knee.value = 4;
  limiter.ratio.value = 12;
  limiter.attack.value = 0.003;
  limiter.release.value = 0.14;

  const comfort = new MasterComfortStage(audioCtx);
  comfort.setSessionAgeSeconds(job.simulatedElapsedHours * 3600);
  comfort.output.connect(limiter);
  mixMasterGain.connect(comfort.input);
  limiter.connect(ctx.destination);

  const isPure = config.mode === 'pure';
  const masterTarget = Math.pow(clamp(config.masterVolume, 0, 1), 1.15) * 1.35;
  mixMasterGain.gain.setValueAtTime(masterTarget, 0);

  const scheduleSteps = (stepSec: number, onStep: (t: number) => void): void => {
    const scheduleNext = (t: number) => {
      if (t >= job.durationSec - 0.05) return;
      const snapT = (Math.round((t * sampleRate) / 128) * 128) / sampleRate;
      if (snapT <= 0 || snapT >= job.durationSec - 0.05) return;
      void ctx.suspend(snapT).then(() => {
        onStep(snapT);
        scheduleNext(snapT + stepSec);
        void ctx.resume();
      });
    };
    scheduleNext(stepSec);
  };

  const noiseMixer = new NoiseMixer(audioCtx);
  noiseMixer.output.connect(noiseBusGain);
  noiseBusGain.connect(mixMasterGain);
  noiseBusGain.gain.setValueAtTime(isPure ? 2.25 : 1.15, 0);

  const sampleLoader = new SampleLoader(audioCtx);
  if (!isPure) {
    await sampleLoader.load();
  }

  noiseMixer.start(config.noise, config.noiseTone ?? DEFAULT_NOISE_TONE);
  const hasSampledAtmo =
    config.noise.rain > 0 ||
    config.noise.fire > 0 ||
    config.noise.waves > 0 ||
    config.noise.wind > 0 ||
    config.noise.vinyl > 0 ||
    config.noise.thunder > 0;
  if (hasSampledAtmo) {
    // Atmosphere samples decode asynchronously; give them time before rendering starts.
    await new Promise((r) => setTimeout(r, 900));
  }

  const tickNoiseEvents = () => {
    const maybeTick = (noiseMixer as unknown as { tickEvents?: () => void }).tickEvents;
    if (typeof maybeTick === 'function') maybeTick.call(noiseMixer);
  };

  if (!isPure) {
    const neuralDsp = new NeuralDspRack(audioCtx);
    const binaural = new BinauralEngine(audioCtx);
    const ambientSynth = new AmbientSynth(audioCtx, undefined, sampleLoader);
    const lofiSynth = new LofiSynth(audioCtx, undefined, sampleLoader);

    ambientSynth.output.connect(musicSumGain);
    lofiSynth.output.connect(musicSumGain);
    musicSumGain.connect(neuralDsp.input);
    neuralDsp.output.connect(musicBusGain);
    musicBusGain.connect(mixMasterGain);
    binaural.output.connect(mixMasterGain);

    const { source, hybridBalance, volume, keyIndex, bpm, brightness } = config.music;
    const ambientGain =
      source === 'ambient' ? 1 : source === 'lofi' ? 0 : Math.cos(clamp(hybridBalance, 0, 1) * Math.PI * 0.5);
    const lofiGain =
      source === 'lofi' ? 1 : source === 'ambient' ? 0 : Math.sin(clamp(hybridBalance, 0, 1) * Math.PI * 0.5);

    musicBusGain.gain.setValueAtTime(Math.pow(clamp(volume, 0, 1), 1.25) * 0.88, 0);
    ambientSynth.start(keyIndex, brightness, ambientGain, config.music.ambientChapter, config.music.melodyEnabled);
    lofiSynth.start(keyIndex, bpm, brightness, lofiGain, {
      drumsEnabled: config.music.drumsEnabled,
      lofiGroove: config.music.lofiGroove,
      lofiTimbre: config.music.lofiTimbre,
      melodyEnabled: config.music.melodyEnabled,
    });
    neuralDsp.start(config.neural);
    const keyDef = getKeyDefinition(keyIndex);
    binaural.start(config.binaural, keyDef.rootHz, source === 'ambient' || volume < 0.28);

    scheduleSteps(0.05, (snapT) => {
      ambientSynth.tick(ambientGain > 0.01);
      lofiSynth.tick(lofiGain > 0.01);
      tickNoiseEvents();
      if (Math.round(snapT * 20) % 10 === 0) {
        noiseMixer.stepMeander(job.globalStartSec + snapT);
      }
    });
  } else {
    scheduleSteps(0.25, (snapT) => {
      noiseMixer.stepMeander(job.globalStartSec + snapT);
      tickNoiseEvents();
    });
  }

  return ctx.startRendering();
}

async function postBytes(path: string, body: BodyInit): Promise<void> {
  const res = await fetch(path, { method: 'POST', body });
  if (!res.ok) throw new Error(`POST ${path} failed: ${res.status}`);
}

async function main(): Promise<void> {
  const job = window.__SONE_AUDIO_JOB__;
  if (!job) throw new Error('Missing window.__SONE_AUDIO_JOB__');
  const rendered = await renderChunk(job);
  const envelope = computeRmsEnvelope(rendered, job.envelopeHz);
  await postBytes(`/audio-env/${job.jobId}`, envelope.buffer as ArrayBuffer);
  await postBytes(`/audio-pcm/${job.jobId}`, toInterleavedS16(rendered));
  document.title = 'DONE';
}

main().catch(async (err) => {
  document.title = 'ERROR';
  const jobId = window.__SONE_AUDIO_JOB__?.jobId ?? 'unknown';
  try {
    await postBytes(`/job-error/${jobId}`, String(err?.stack ?? err));
  } catch {
    // The orchestrator times out and reports the failure.
  }
});
