#!/usr/bin/env node
/**
 * Sone 8-Hour Virtual-Time Stress, Node-Leak & Harmonic Diversity Soak Verifier
 *
 * Simulates 8 continuous hours (28,800 seconds) of Sone's real TypeScript DSP engine
 * against an instrumented Web Audio runtime that enforces real WebKit/Chrome AudioParam
 * invariants (no NaN/Inf, no <=0 exponential ramps), tracks every node lifecycle for
 * zero memory/node leaks, verifies 0 minor-2nd voicing clashes, and audits multi-hour
 * harmonic & binaural carrier evolution.
 */
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const requireFromVite = createRequire(import.meta.resolve('vite'));
const esbuild = requireFromVite('esbuild');

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');

function createInstrumentedAudioContext(sampleRate = 44100) {
  let currentTime = 0;
  let createdNodes = 0;
  let disconnectedNodes = 0;
  let paramErrors = 0;
  const paramErrorSamples = [];
  const activeEnds = [];

  const checkFinite = (val, label) => {
    if (typeof val !== 'number' || !Number.isFinite(val)) {
      paramErrors++;
      if (paramErrorSamples.length < 8) {
        paramErrorSamples.push(`${label} non-finite (${val}) @ t=${currentTime.toFixed(2)}s`);
      }
    }
  };

  const makeParam = (initial = 0, name = 'param') => {
    let val = initial;
    return {
      get value() {
        return val;
      },
      set value(v) {
        checkFinite(v, `${name}.value`);
        val = v;
      },
      setValueAtTime(v, t) {
        checkFinite(v, `${name}.setValueAtTime`);
        checkFinite(t, `${name}.setValueAtTime.t`);
        val = v;
        return this;
      },
      linearRampToValueAtTime(v, t) {
        checkFinite(v, `${name}.linearRamp`);
        checkFinite(t, `${name}.linearRamp.t`);
        val = v;
        return this;
      },
      exponentialRampToValueAtTime(v, t) {
        checkFinite(v, `${name}.expRamp`);
        checkFinite(t, `${name}.expRamp.t`);
        if (v <= 0) {
          paramErrors++;
          if (paramErrorSamples.length < 8) {
            paramErrorSamples.push(`${name}.expRamp <= 0 (${v}) @ t=${currentTime.toFixed(2)}s`);
          }
        }
        val = v;
        return this;
      },
      setTargetAtTime(v, t, tau) {
        checkFinite(v, `${name}.setTarget`);
        checkFinite(t, `${name}.setTarget.t`);
        checkFinite(tau, `${name}.setTarget.tau`);
        val = v;
        return this;
      },
      setValueCurveAtTime(curve, t, dur) {
        checkFinite(t, `${name}.curve.t`);
        checkFinite(dur, `${name}.curve.dur`);
        if (curve && curve.length > 0) val = curve[curve.length - 1];
        return this;
      },
      cancelScheduledValues(t) {
        checkFinite(t, `${name}.cancel.t`);
        return this;
      },
    };
  };

  const makeBaseNode = (kind) => {
    createdNodes++;
    let disconnected = false;
    return {
      __kind: kind,
      channelCount: 2,
      channelCountMode: 'max',
      channelInterpretation: 'speakers',
      connect() {
        return arguments[0];
      },
      disconnect() {
        if (!disconnected) {
          disconnected = true;
          disconnectedNodes++;
        }
      },
    };
  };

  const registerScheduledStop = (node, stopAt) => {
    activeEnds.push({ node, stopAt });
  };

  const ctx = {
    sampleRate,
    get currentTime() {
      return currentTime;
    },
    destination: makeBaseNode('destination'),
    createBuffer(channels, length, sr = sampleRate) {
      const chs = Array.from({ length: channels }, () => new Float32Array(length));
      return {
        numberOfChannels: channels,
        length,
        sampleRate: sr,
        duration: length / sr,
        getChannelData(i) {
          return chs[i];
        },
      };
    },
    createPeriodicWave(real, imag) {
      return { real, imag };
    },
    createGain() {
      return { ...makeBaseNode('gain'), gain: makeParam(1, 'gain') };
    },
    createBiquadFilter() {
      return {
        ...makeBaseNode('biquad'),
        type: 'lowpass',
        frequency: makeParam(350, 'freq'),
        Q: makeParam(1, 'Q'),
        gain: makeParam(0, 'filterGain'),
      };
    },
    createDelay() {
      return { ...makeBaseNode('delay'), delayTime: makeParam(0, 'delayTime') };
    },
    createStereoPanner() {
      return { ...makeBaseNode('panner'), pan: makeParam(0, 'pan') };
    },
    createChannelSplitter() {
      return makeBaseNode('splitter');
    },
    createChannelMerger() {
      return makeBaseNode('merger');
    },
    createConvolver() {
      return { ...makeBaseNode('convolver'), buffer: null };
    },
    createWaveShaper() {
      return { ...makeBaseNode('shaper'), curve: null, oversample: 'none' };
    },
    createDynamicsCompressor() {
      return {
        ...makeBaseNode('compressor'),
        threshold: makeParam(-24, 'threshold'),
        knee: makeParam(30, 'knee'),
        ratio: makeParam(12, 'ratio'),
        attack: makeParam(0.003, 'attack'),
        release: makeParam(0.25, 'release'),
      };
    },
    createOscillator() {
      const node = {
        ...makeBaseNode('osc'),
        type: 'sine',
        frequency: makeParam(440, 'oscFreq'),
        detune: makeParam(0, 'oscDetune'),
        onended: null,
        setPeriodicWave() {},
        start() {},
        stop(when = currentTime) {
          registerScheduledStop(node, when);
        },
      };
      return node;
    },
    createBufferSource() {
      const node = {
        ...makeBaseNode('bufSrc'),
        buffer: null,
        loop: false,
        loopStart: 0,
        loopEnd: 0,
        playbackRate: makeParam(1, 'rate'),
        detune: makeParam(0, 'bufDetune'),
        onended: null,
        start(when = currentTime, _offset = 0, duration) {
          if (!node.loop) {
            const dur = duration ?? node.buffer?.duration ?? 0.5;
            registerScheduledStop(node, when + dur);
          }
        },
        stop(when = currentTime) {
          registerScheduledStop(node, when);
        },
      };
      return node;
    },
    advanceTo(nextTime) {
      currentTime = nextTime;
      // Flush finished ephemeral nodes (triggers real onended cleanup)
      let write = 0;
      for (let i = 0; i < activeEnds.length; i++) {
        const entry = activeEnds[i];
        if (entry.stopAt <= currentTime) {
          if (typeof entry.node.onended === 'function') {
            entry.node.onended();
            entry.node.onended = null;
          }
        } else {
          activeEnds[write++] = entry;
        }
      }
      activeEnds.length = write;
    },
    getStats() {
      return {
        createdNodes,
        disconnectedNodes,
        activeNodes: createdNodes - disconnectedNodes,
        pendingStops: activeEnds.length,
        paramErrors,
        paramErrorSamples,
      };
    },
  };

  return ctx;
}

async function bundleEngineModules() {
  const entrySource = `
    export { GenerativeHarmonyEngine } from './src/audio/generativeHarmony.ts';
    export { AmbientSynth } from './src/audio/ambientSynth.ts';
    export { LofiSynth } from './src/audio/lofiSynth.ts';
    export { BinauralEngine } from './src/audio/binaural.ts';
    export { NeuralDspRack } from './src/audio/neuralDsp.ts';
    export { NoiseMixer } from './src/audio/noiseMixer.ts';
    export { MasterComfortStage } from './src/audio/masterComfort.ts';
    export { MODE_PRESETS, DEFAULT_NOISE_TONE } from './src/types/audio.ts';
  `;

  const res = await esbuild.build({
    stdin: { contents: entrySource, resolveDir: ROOT, loader: 'ts' },
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'node',
    target: 'es2022',
    define: {
      'import.meta.env': JSON.stringify({ BASE_URL: '/' }),
    },
  });
  return import('data:text/javascript;base64,' + Buffer.from(res.outputFiles[0].text).toString('base64'));
}

async function runEightHourSoak(mod, modeName, isHybrid) {
  const ctx = createInstrumentedAudioContext(44100);
  const preset = structuredClone(isHybrid ? mod.MODE_PRESETS.focus : mod.MODE_PRESETS.relax);
  const harmony = new mod.GenerativeHarmonyEngine();
  const initialKey = harmony.initSession({
    mode: preset.mode,
    fallbackKeyIndex: preset.music.keyIndex,
    lockToFallbackKey: false,
  });

  const keysVisited = new Set([initialKey.keyLabel]);
  const chordsVisited = new Set([harmony.getCurrentChord().name]);
  const carriersVisited = new Set();
  let voicingClashes = 0;

  const binaural = new mod.BinauralEngine(ctx);
  const neuralDsp = new mod.NeuralDspRack(ctx);
  const noiseMixer = new mod.NoiseMixer(ctx);
  const comfort = new mod.MasterComfortStage(ctx);

  const onHarmony = (info) => {
    const keyCtx = harmony.getKeyContext();
    const chord = harmony.getCurrentChord();
    keysVisited.add(keyCtx.keyLabel);
    chordsVisited.add(chord.name);
    for (let i = 0; i < 3; i++) {
      if (chord.lofiVoicing[i + 1] - chord.lofiVoicing[i] === 1) voicingClashes++;
      if (chord.ambientVoicing[i + 1] - chord.ambientVoicing[i] === 1) voicingClashes++;
      if (chord.beat3Chord) {
        if (chord.beat3Chord.lofiVoicing[i + 1] - chord.beat3Chord.lofiVoicing[i] === 1) {
          voicingClashes++;
        }
      }
    }
    if (chord.beat3Chord) {
      chordsVisited.add(chord.beat3Chord.name);
    }
    binaural.setMusicalRootHz(info.rootHz, 0.35);
  };

  const ambient = new mod.AmbientSynth(ctx, onHarmony, undefined, harmony);
  const lofi = new mod.LofiSynth(ctx, onHarmony, undefined, harmony);

  ambient.output.connect(neuralDsp.input);
  lofi.output.connect(neuralDsp.input);
  neuralDsp.output.connect(comfort.input);
  noiseMixer.output.connect(comfort.input);
  binaural.output.connect(comfort.input);
  comfort.output.connect(ctx.destination);

  noiseMixer.start(preset.noise, preset.noiseTone ?? mod.DEFAULT_NOISE_TONE);
  ambient.start(preset.music.keyIndex, preset.music.brightness, isHybrid ? 0.65 : 1.0, 'auto', true);
  lofi.start(preset.music.keyIndex, preset.music.bpm, preset.music.brightness, isHybrid ? 0.76 : 0, {
    drumsEnabled: true,
    lofiGroove: 'auto',
    lofiTimbre: 'auto',
    melodyEnabled: true,
  });
  neuralDsp.start(preset.neural);
  binaural.start(preset.binaural, initialKey.rootHz, !isHybrid);

  const TOTAL_HOURS = 8;
  const TOTAL_SEC = TOTAL_HOURS * 3600;
  // Step at 100ms (10 Hz) — fine enough to trigger every 16th note, pad breath, and macro tick cleanly across 28,800s!
  const DT = 0.1;
  const checkpoints = [1800, 3600, 7200, 14400, 21600, 28800];
  const report = [];

  for (let step = 1; step <= Math.round(TOTAL_SEC / DT); step++) {
    const t = step * DT;
    ctx.advanceTo(t);
    ambient.tick(true, isHybrid);
    lofi.tick(isHybrid);

    if (step % 5 === 0) {
      // 2 Hz macro director & evolution ticks
      noiseMixer.tickEvents();
      noiseMixer.stepMeander(t);
      comfort.setSessionAgeSeconds(t);
      binaural.stepEvolution(t);
      neuralDsp.stepEvolution(t);
      carriersVisited.add(Math.round(binaural.getState().activeCarrierHz));
    }

    if (checkpoints.includes(Math.round(t)) && Math.abs(t - Math.round(t)) < 1e-6) {
      const s = ctx.getStats();
      report.push({
        hour: Number((t / 3600).toFixed(1)),
        activeNodes: s.activeNodes,
        createdTotal: s.createdNodes,
        keys: keysVisited.size,
        chords: chordsVisited.size,
        carriers: carriersVisited.size,
      });
    }
  }

  // Verify clean disposal + drain in-flight notes releases literally 100% of audio nodes
  ambient.dispose();
  lofi.dispose();
  binaural.dispose();
  neuralDsp.dispose();
  noiseMixer.dispose();
  comfort.dispose();
  ctx.advanceTo(TOTAL_SEC + 12);

  const finalStats = ctx.getStats();
  const hour05Active = report[0]?.activeNodes ?? 0;
  const hour8Active = report[report.length - 1]?.activeNodes ?? 0;
  const longTermGrowth = hour8Active - hour05Active;
  const leakedAfterDispose = Math.max(0, finalStats.activeNodes - 1); // 1 = ctx.destination

  console.log(`\n=== 8-HOUR SOAK: ${modeName} ===`);
  for (const r of report) {
    console.log(
      `  Hour ${String(r.hour).padStart(3)} | activeNodes=${String(r.activeNodes).padStart(3)} (totalCreated=${r.createdTotal}) | keys=${r.keys} chords=${r.chords} carriers=${r.carriers}`
    );
  }
  console.log(
    `  Summary  | longTermGrowth=${longTermGrowth} | leakedAfterDispose=${leakedAfterDispose} | paramErrors=${finalStats.paramErrors} | voicingClashes=${voicingClashes} | distinctKeys=${keysVisited.size} | distinctChords=${chordsVisited.size} | distinctCarriers=${carriersVisited.size}`
  );
  if (finalStats.paramErrorSamples.length > 0) {
    console.log('  ParamErrors:', finalStats.paramErrorSamples);
  }

  const passed =
    Math.abs(longTermGrowth) <= 40 &&
    leakedAfterDispose === 0 &&
    finalStats.paramErrors === 0 &&
    voicingClashes === 0 &&
    keysVisited.size >= 4 &&
    chordsVisited.size >= 15 &&
    carriersVisited.size >= 3;

  return {
    modeName,
    passed,
    longTermGrowth,
    leakedAfterDispose,
    paramErrors: finalStats.paramErrors,
    voicingClashes,
    keys: keysVisited.size,
    chords: chordsVisited.size,
    carriers: carriersVisited.size,
  };
}

async function main() {
  const t0 = Date.now();
  const mod = await bundleEngineModules();
  const resHybrid = await runEightHourSoak(mod, 'Steady (Hybrid 8h)', true);
  const resAmbient = await runEightHourSoak(mod, 'Drift (Ambient 8h)', false);
  const elapsed = ((Date.now() - t0) / 1000).toFixed(2);
  console.log(`\nCompleted 16 simulated audio hours in ${elapsed}s.`);

  if (!resHybrid.passed || !resAmbient.passed) {
    console.error('SOAK CHECK FAILED:', { resHybrid, resAmbient });
    process.exit(1);
  }
  console.log('ALL 8-HOUR STRESS & ZERO-LEAK INVARIANTS PASSED.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
