import { AmbientSynth } from '../../src/audio/ambientSynth';
import { BinauralEngine } from '../../src/audio/binaural';
import { GenerativeHarmonyEngine } from '../../src/audio/generativeHarmony';
import { LofiSynth } from '../../src/audio/lofiSynth';
import { MasterComfortStage } from 'virtual:sone-master-comfort';
import { NeuralDspRack } from '../../src/audio/neuralDsp';
import { NoiseMixer } from '../../src/audio/noiseMixer';
import { SampleLoader } from '../../src/audio/sampleLoader';
import {
  computeMasterTiltDb,
  MASTER_TILT_HIGH_SHELF_HZ,
  MASTER_TILT_LOW_SHELF_HZ,
} from '../../src/audio/spectralNoise';
import { clamp, createTransparentSafetyCeilingCurve } from '../../src/audio/utils';
import {
  DEFAULT_NOISE_TONE,
  MODE_PRESETS,
  type AudioMixConfig,
  type AudioOutputRoute,
} from '../../src/types/audio';

declare global {
  interface Window {
    __SONE_SAMPLES__?: Record<string, string>;
    __SONE_SCENARIO__?: {
      id: string;
      durationSec: number;
      sampleRate: number;
      simulatedElapsedHours?: number;
      /** Optional output route (default 'auto', the Web default). */
      route?: AudioOutputRoute;
      /** Optional master Warm/Crisp tilt (-1..1, default 0). */
      masterTilt?: number;
    };
  }
}

function base64ToArrayBuffer(b64: string): ArrayBuffer {
  const binary = atob(b64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

// Intercept fetch for local bundled samples & manifest inside file:// OfflineAudioContext
const origFetch = window.fetch.bind(window);
window.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const rawUrl = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  const cleanPath = rawUrl.replace(/^https?:\/\/[^/]+/, '').replace(/^file:\/\//, '');
  const samples = window.__SONE_SAMPLES__ ?? {};

  if (cleanPath in samples) {
    const val = samples[cleanPath];
    if (cleanPath.endsWith('.json')) {
      return new Response(val, {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    const buf = base64ToArrayBuffer(val);
    return new Response(buf, {
      status: 200,
      headers: { 'Content-Type': 'audio/mpeg' },
    });
  }
  return origFetch(input, init);
}) as typeof window.fetch;

function encodeWav16Stereo(buffer: AudioBuffer): Uint8Array {
  const numChannels = 2;
  const sampleRate = buffer.sampleRate;
  const length = buffer.length;
  const bytesPerSample = 2;
  const blockAlign = numChannels * bytesPerSample;
  const dataSize = length * blockAlign;
  const out = new ArrayBuffer(44 + dataSize);
  const view = new DataView(out);

  const writeStr = (off: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i));
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);

  const chL = buffer.getChannelData(0);
  const chR = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : chL;
  let offset = 44;
  for (let i = 0; i < length; i++) {
    const l = clamp(chL[i], -1, 1);
    const r = clamp(chR[i], -1, 1);
    view.setInt16(offset, l < 0 ? Math.round(l * 32768) : Math.round(l * 32767), true);
    view.setInt16(offset + 2, r < 0 ? Math.round(r * 32768) : Math.round(r * 32767), true);
    offset += 4;
  }
  return new Uint8Array(out);
}

function uint8ToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  let out = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const sub = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    out += String.fromCharCode(...sub);
  }
  return btoa(out);
}

function buildScenarioConfig(id: string): {
  config: AudioMixConfig;
  binauralOnly?: boolean;
} {
  if (id === 'pure-brown') {
    const base = structuredClone(MODE_PRESETS.pure);
    base.noise.brown = 0.55;
    base.noiseTone = { warmth: 0.5, motion: 0.35, meander: false, perSound: {} };
    return { config: base };
  }
  if (id === 'pure-brown-warm') {
    const base = structuredClone(MODE_PRESETS.pure);
    base.noise.brown = 0.85;
    base.noiseTone = { warmth: 0.02, motion: 0, meander: false, perSound: {} };
    return { config: base };
  }
  if (id === 'pure-rain-fire') {
    const base = structuredClone(MODE_PRESETS.pure);
    base.noise.brown = 0;
    base.noise.rain = 0.42;
    base.noise.fire = 0.42;
    base.noiseTone = { warmth: 0.5, motion: 0.5, meander: true, perSound: {} };
    return { config: base };
  }
  if (id === 'pure-waves-wind') {
    const base = structuredClone(MODE_PRESETS.pure);
    base.noise.brown = 0;
    base.noise.waves = 0.44;
    base.noise.wind = 0.36;
    base.noiseTone = { warmth: 0.5, motion: 0.5, meander: true, perSound: {} };
    return { config: base };
  }
  if (id === 'pure-thunder-bowl') {
    const base = structuredClone(MODE_PRESETS.pure);
    base.noise.brown = 0;
    base.noise.thunder = 0.38;
    base.noise.bowl = 0.32;
    base.noiseTone = { warmth: 0.5, motion: 0.5, meander: true, perSound: {} };
    return { config: base };
  }
  if (id === 'drift-ambient') {
    return { config: structuredClone(MODE_PRESETS.relax) };
  }
  if (id === 'steady-hybrid') {
    return { config: structuredClone(MODE_PRESETS.focus) };
  }
  if (id === 'pulse-lofi' || id === 'pulse-lofi-sessionB') {
    return { config: structuredClone(MODE_PRESETS['adhd-beta']) };
  }
  if (id === 'binaural-iso-check') {
    const base = structuredClone(MODE_PRESETS.focus);
    base.binaural.enabled = true;
    base.binaural.beatHz = 14;
    base.binaural.carrierHz = 196;
    base.binaural.harmonicLock = false;
    base.binaural.volume = 0.7;
    return { config: base, binauralOnly: true };
  }
  throw new Error(`Unknown scenario: ${id}`);
}

async function run(): Promise<void> {
  const spec = window.__SONE_SCENARIO__ ?? {
    id: 'pure-brown',
    durationSec: 20,
    sampleRate: 44100,
  };

  const { config, binauralOnly } = buildScenarioConfig(spec.id);
  const sampleRate = spec.sampleRate;
  const totalSamples = Math.floor(sampleRate * spec.durationSec);
  const ctx = new OfflineAudioContext(2, totalSamples, sampleRate);
  const audioCtx = ctx as unknown as AudioContext;

  const route: AudioOutputRoute = spec.route ?? 'auto';
  const masterTilt = clamp(spec.masterTilt ?? 0, -1, 1);
  const tiltDb = computeMasterTiltDb(masterTilt, route, 'noise');
  const musicTiltDb = computeMasterTiltDb(masterTilt, route, 'music');

  // Build faithful Sone master topology (mirrors OpenBrainAudioEngine.ensureGraph)
  const musicSumGain = ctx.createGain();
  musicSumGain.channelCount = 2;
  musicSumGain.channelCountMode = 'explicit';

  const musicBusGain = ctx.createGain();
  musicBusGain.channelCount = 2;
  musicBusGain.channelCountMode = 'explicit';

  const noiseBusGain = ctx.createGain();
  noiseBusGain.channelCount = 2;
  noiseBusGain.channelCountMode = 'explicit';

  // Sampled atmospheres keep the v3 staging: atmosphereBus (1.58 / 1.08) -> mixMaster -> limiter
  const atmosphereBusGain = ctx.createGain();
  atmosphereBusGain.channelCount = 2;
  atmosphereBusGain.channelCountMode = 'explicit';

  const noiseMasterGain = ctx.createGain();
  noiseMasterGain.channelCount = 2;
  noiseMasterGain.channelCountMode = 'explicit';

  const noiseWarmLowShelf = ctx.createBiquadFilter();
  noiseWarmLowShelf.type = 'lowshelf';
  noiseWarmLowShelf.frequency.value = MASTER_TILT_LOW_SHELF_HZ;
  noiseWarmLowShelf.gain.value = tiltDb.lowDb;

  const noiseWarmHighShelf = ctx.createBiquadFilter();
  noiseWarmHighShelf.type = 'highshelf';
  noiseWarmHighShelf.frequency.value = MASTER_TILT_HIGH_SHELF_HZ;
  noiseWarmHighShelf.gain.value = tiltDb.highDb;

  const mixMasterGain = ctx.createGain();
  mixMasterGain.channelCount = 2;
  mixMasterGain.channelCountMode = 'explicit';
  atmosphereBusGain.connect(mixMasterGain);

  const masterWarmLowShelf = ctx.createBiquadFilter();
  masterWarmLowShelf.type = 'lowshelf';
  masterWarmLowShelf.frequency.value = MASTER_TILT_LOW_SHELF_HZ;
  masterWarmLowShelf.gain.value = musicTiltDb.lowDb;

  const masterWarmHighShelf = ctx.createBiquadFilter();
  masterWarmHighShelf.type = 'highshelf';
  masterWarmHighShelf.frequency.value = MASTER_TILT_HIGH_SHELF_HZ;
  masterWarmHighShelf.gain.value = musicTiltDb.highDb;

  const limiter = ctx.createDynamicsCompressor();
  limiter.threshold.value = -3.0;
  limiter.knee.value = 12;
  limiter.ratio.value = 8;
  limiter.attack.value = 0.035;
  limiter.release.value = 0.3;

  const safetyCeiling = ctx.createWaveShaper();
  safetyCeiling.curve = createTransparentSafetyCeilingCurve(0.8, 0.93, 4097);
  safetyCeiling.oversample = '4x';
  safetyCeiling.channelCount = 2;
  safetyCeiling.channelCountMode = 'explicit';

  // Music / binaural: mixMasterGain -> warm shelves -> MasterComfort.input -> limiter -> ceiling
  // Sampled atmospheres: atmosphereBus -> mixMasterGain (same path as music, with the limiter)
  // Spectral noise: noiseBus -> noiseMaster -> noise warm shelves -> MasterComfort.noiseInput -> ceiling
  mixMasterGain.connect(masterWarmLowShelf);
  masterWarmLowShelf.connect(masterWarmHighShelf);
  noiseBusGain.connect(noiseMasterGain);
  noiseMasterGain.connect(noiseWarmLowShelf);
  noiseWarmLowShelf.connect(noiseWarmHighShelf);
  if (typeof MasterComfortStage === 'function') {
    const comfort = new MasterComfortStage(audioCtx);
    comfort.setOutputRoute(route);
    if (typeof spec.simulatedElapsedHours === 'number') {
      comfort.setSessionAgeSeconds(spec.simulatedElapsedHours * 3600);
    }
    masterWarmHighShelf.connect(comfort.input);
    comfort.output.connect(limiter);
    noiseWarmHighShelf.connect(comfort.noiseInput);
    comfort.noiseOutput.connect(safetyCeiling);
  } else {
    masterWarmHighShelf.connect(limiter);
    noiseWarmHighShelf.connect(safetyCeiling);
  }
  limiter.connect(safetyCeiling);
  safetyCeiling.connect(ctx.destination);

  const isPure = config.mode === 'pure';
  const masterTarget = Math.pow(clamp(config.masterVolume, 0, 1), 1.15) * 1.24;
  mixMasterGain.gain.setValueAtTime(binauralOnly ? 1.0 : masterTarget, 0);
  noiseMasterGain.gain.setValueAtTime(
    Math.min(1, Math.pow(clamp(config.masterVolume, 0, 1), 1.15)),
    0
  );

  const scheduleSteps = (stepSec: number, onStep: (t: number) => void): void => {
    const scheduleNext = (t: number) => {
      if (t >= spec.durationSec - 0.05) return;
      const snapT = Math.round(t * sampleRate / 128) * 128 / sampleRate;
      if (snapT <= 0 || snapT >= spec.durationSec - 0.05) return;
      void ctx.suspend(snapT).then(() => {
        onStep(snapT);
        scheduleNext(snapT + stepSec);
        void ctx.resume();
      });
    };
    scheduleNext(stepSec);
  };

  const sessionMeta: {
    keyLabel?: string;
    modalFamily?: string;
    chords: string[];
  } = { chords: [] };

  if (binauralOnly) {
    const binaural = new BinauralEngine(audioCtx);
    binaural.setOutputRoute(route);
    binaural.output.connect(mixMasterGain);
    binaural.start(config.binaural, 196, false);
    if (typeof spec.simulatedElapsedHours === 'number' && spec.simulatedElapsedHours > 0) {
      binaural.stepEvolution(spec.simulatedElapsedHours * 3600);
    }
  } else {
    const noiseMixer = new NoiseMixer(audioCtx);
    noiseMixer.setOutputRoute(route);
    noiseMixer.setMasterWarmthTilt(masterTilt);
    noiseMixer.output.connect(noiseBusGain);
    noiseBusGain.gain.setValueAtTime(isPure ? 1.0 : 0.62, 0);
    noiseMixer.atmosphereOutput.connect(atmosphereBusGain);
    atmosphereBusGain.gain.setValueAtTime(isPure ? 1.58 : 1.08, 0);

    // Preload samples BEFORE startRendering so OfflineAudioContext has decoded buffers ready at t=0
    const sampleLoader = new SampleLoader(audioCtx);
    if (!isPure) {
      await sampleLoader.load();
    }

    noiseMixer.start(config.noise, config.noiseTone ?? DEFAULT_NOISE_TONE);
    // Give async atmosphere sample decode promises a moment to resolve before rendering starts
    const hasSampledAtmo =
      config.noise.rain > 0 ||
      config.noise.fire > 0 ||
      config.noise.waves > 0 ||
      config.noise.wind > 0 ||
      config.noise.vinyl > 0 ||
      config.noise.thunder > 0;
    if (hasSampledAtmo) {
      await new Promise((r) => setTimeout(r, 350));
    }

    let ambientSynth: AmbientSynth | null = null;
    let lofiSynth: LofiSynth | null = null;

    if (!isPure) {
      const neuralDsp = new NeuralDspRack(audioCtx);
      const binaural = new BinauralEngine(audioCtx);
      binaural.setOutputRoute(route);
      const harmonyBrain = new GenerativeHarmonyEngine();
      const keyCtx = harmonyBrain.initSession({
        mode: config.mode,
        fallbackKeyIndex: config.music.keyIndex,
        lockToFallbackKey: false,
      });
      sessionMeta.keyLabel = keyCtx.keyLabel;
      sessionMeta.modalFamily = keyCtx.modalFamily;

      const recordChord = (info: { rootHz: number; chordName: string }) => {
        binaural.setMusicalRootHz(info.rootHz, 0.35);
        if (sessionMeta.chords[sessionMeta.chords.length - 1] !== info.chordName) {
          sessionMeta.chords.push(info.chordName);
        }
      };

      ambientSynth = new AmbientSynth(audioCtx, recordChord, sampleLoader, harmonyBrain);
      lofiSynth = new LofiSynth(audioCtx, recordChord, sampleLoader, harmonyBrain);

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
      const lofiAudible = lofiGain > 0.01;

      musicBusGain.gain.setValueAtTime(Math.pow(clamp(volume, 0, 1), 1.25) * 0.88, 0);
      ambientSynth.start(keyIndex, brightness, ambientGain, config.music.ambientChapter, config.music.melodyEnabled);
      lofiSynth.start(keyIndex, bpm, brightness, lofiGain, {
        drumsEnabled: config.music.drumsEnabled,
        lofiGroove: config.music.lofiGroove,
        lofiTimbre: config.music.lofiTimbre,
        melodyEnabled: config.music.melodyEnabled,
      });
      neuralDsp.start(config.neural);
      binaural.start(config.binaural, keyCtx.rootHz, source === 'ambient' || volume < 0.28);
      const baseElapsedSec = (spec.simulatedElapsedHours ?? 0) * 3600;
      if (baseElapsedSec > 0) {
        binaural.stepEvolution(baseElapsedSec);
        neuralDsp.stepEvolution(baseElapsedSec);
      }

      scheduleSteps(0.05, (snapT) => {
        ambientSynth?.tick(ambientGain > 0.01, lofiAudible);
        lofiSynth?.tick(lofiAudible);
        const maybeTick = (noiseMixer as unknown as { tickEvents?: () => void }).tickEvents;
        if (typeof maybeTick === 'function') {
          maybeTick.call(noiseMixer);
        }
        if (Math.round(snapT * 20) % 10 === 0) {
          noiseMixer.stepMeander(baseElapsedSec + snapT);
          binaural.stepEvolution(baseElapsedSec + snapT);
          neuralDsp.stepEvolution(baseElapsedSec + snapT);
        }
      });
    } else {
      scheduleSteps(0.25, (snapT) => {
        noiseMixer.stepMeander(snapT);
        const maybeTick = (noiseMixer as unknown as { tickEvents?: () => void }).tickEvents;
        if (typeof maybeTick === 'function') {
          maybeTick.call(noiseMixer);
        }
      });
    }
  }

  const rendered = await ctx.startRendering();
  const wavBytes = encodeWav16Stereo(rendered);
  const b64 = uint8ToBase64(wavBytes);

  const metaEl = document.createElement('pre');
  metaEl.id = 'sone-eval-meta';
  metaEl.textContent = JSON.stringify(sessionMeta);
  document.body.appendChild(metaEl);

  const pre = document.createElement('pre');
  pre.id = 'sone-eval-result';
  pre.textContent = b64;
  document.body.appendChild(pre);
  document.title = 'DONE';
}

run().catch((err) => {
  const pre = document.createElement('pre');
  pre.id = 'sone-eval-error';
  pre.textContent = String(err?.stack ?? err);
  document.body.appendChild(pre);
  document.title = 'ERROR';
});
