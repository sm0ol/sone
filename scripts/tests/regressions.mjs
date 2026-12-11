import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { OpenBrainAudioEngine } from '../../src/audio/engine';
import { restoreTimerEngine } from '../../src/hooks/useTimer';
import { MODE_PRESETS } from '../../src/types/audio';
import { cloneMixConfig } from '../../src/storage/db';
import { sanitizeAudioMixConfig, encodeMixToHash, decodeMixFromHash } from '../../src/storage/durability';
import { completionAction, creditedSeconds, followsPlayback } from '../../src/audio/sessionPolicy';
import { sleepEnvelope } from '../../src/audio/sleepEnvelope';
import {
  packEngineConfig, PACKED_CONFIG_LENGTH, PACKED_CONFIG_INDEX as I,
  SONE_DSP_ABI_VERSION, SONE_ATMOS_ORDER, SONE_CHAPTER, SONE_DELIVERY, SONE_PALETTE,
} from '../../src/audio/wasmConfigPack';

test('saved and shared mixes preserve all selectable sound settings', () => {
  for (const preset of Object.values(MODE_PRESETS)) {
    for (const palette of Object.keys(SONE_PALETTE)) {
      for (const deliveryMode of Object.keys(SONE_DELIVERY)) {
        for (const ambientChapter of Object.keys(SONE_CHAPTER)) {
          const mix = cloneMixConfig(preset);
          Object.assign(mix.music, { palette, ambientChapter });
          mix.binaural.deliveryMode = deliveryMode;
          mix.neural.rhythmLock = true;
          mix.noiseTone = {
            warmth: 0.5, motion: 0.5, meander: true,
            perSound: { rain: { tone: 0.5, motion: 0.503 }, waves: { motion: 0 } },
          };
          assert.deepEqual(sanitizeAudioMixConfig(JSON.parse(JSON.stringify(mix))), mix);
          assert.deepEqual(decodeMixFromHash(encodeMixToHash(mix)), mix);
        }
      }
    }
  }
});

test('older v1 links keep working and invalid controls fall back safely', () => {
  const raw = { v: 1, m: 'pure', mv: 0.3, mu: ['ambient', 0, 0, 70, 0.5, 0],
    bi: [0, 8, 174, 1, 0], ne: [0, 6, 0, 0], no: [0.75, 0, 0, 0] };
  const mix = decodeMixFromHash('#mix=' + Buffer.from(JSON.stringify(raw)).toString('base64url'));
  assert.equal(mix.noise.brown, 0.75);
  assert.equal(mix.binaural.deliveryMode, 'auto');
  assert.equal(mix.noiseTone.meander, false);
  mix.music.palette = 'unknown';
  mix.binaural.deliveryMode = 'unknown';
  mix.neural.rhythmLock = 'false';
  const safe = sanitizeAudioMixConfig(mix);
  assert.equal(safe.music.palette, 'auto');
  assert.equal(safe.binaural.deliveryMode, 'auto');
  assert.equal(safe.neural.rhythmLock, false);
});

test('passive milestones stay silent and credit each interval once', () => {
  for (const sleep of [true, false]) assert.equal(completionAction('infinite', sleep), 'record');
  assert.equal(completionAction('countdown', true), 'stop');
  assert.equal(completionAction('countdown', false), 'alert');
  assert.equal(completionAction('pomodoro', true), 'alert');
  const total = [25, 50, 75].reduce((sum, m) => sum + creditedSeconds('infinite', m * 60), 0);
  assert.equal(total, 75 * 60);
  assert.equal(creditedSeconds('countdown', 50 * 60), 50 * 60);
});

test('external play resumes a paused countdown without releasing an intentional hold', () => {
  assert.equal(followsPlayback('countdown', false), true);
  assert.equal(followsPlayback('countdown', true), false);
  assert.equal(followsPlayback('pomodoro', false), true);
  assert.equal(followsPlayback('infinite', false), false);
});

test('a fresh iOS web view attaches silently and the first pause reaches native audio', () => {
  const messages = [];
  const host = {
    __SONE_PLATFORM__: 'ios',
    __SONE_NATIVE_AUDIO__: true,
    webkit: { messageHandlers: { sone: { postMessage: message => messages.push(message) } } },
  };
  const previous = globalThis.window;
  globalThis.window = host;
  const engine = new OpenBrainAudioEngine();
  try {
    const states = [];
    engine.subscribeTelemetry(t => states.push(t.isPlaying));
    const bridge = host.__soneNativeAudioBridge;
    assert.ok(bridge, 'native callbacks must be registered before Play');
    const mix = cloneMixConfig(MODE_PRESETS.pure);
    engine.updateConfig(mix);
    messages.length = 0;
    bridge.onState({ isPlaying: true });
    bridge.onState({ isPlaying: true });
    assert.equal(states.at(-1), true);
    assert.deepEqual(messages, [], 'reconnection must not send a new start or rewrite the mix');
    engine.stop();
    assert.equal(states.at(-1), false);
    assert.deepEqual(messages.map(m => m.action), ['stop']);
    // A missed system resume and a later native pause must work in both directions.
    bridge.onState({ isPlaying: true });
    assert.equal(states.at(-1), true);
    bridge.onState({ isPlaying: false });
    assert.equal(states.at(-1), false);
    assert.equal(messages.length, 1, 'native state changes must not echo commands');
  } finally {
    engine.dispose();
    if (previous === undefined) delete globalThis.window;
    else globalThis.window = previous;
  }
});

test('recovering a live timer keeps its remaining time and an explicit hold', () => {
  const timer = { mode: 'countdown', phase: 'work', durationMinutes: 50, breakMinutes: 5,
    remainingSec: 720, held: false, running: true };
  const live = restoreTimerEngine(timer, 12345);
  assert.equal(live.accumulatedMs, 2280000);
  assert.equal(live.anchorWallMs, 12345);
  const held = restoreTimerEngine({ ...timer, held: true }, 12345);
  assert.equal(held.accumulatedMs, live.accumulatedMs);
  assert.equal(held.anchorWallMs, null);
  assert.equal(held.isRunning, false);
  const paused = restoreTimerEngine({ ...timer, running: false }, 12345);
  assert.equal(paused.isRunning, false);
  assert.equal(paused.accumulatedMs, live.accumulatedMs);
  assert.equal(restoreTimerEngine({ ...timer, mode: 'infinite' }, 12345).isRunning, false);
});

test('holding a sleep countdown freezes gain, completion stays silent, replay resets it', () => {
  const timer = { mode: 'countdown', isRunning: true, totalSec: 3000, progress: 0.97 };
  const live = sleepEnvelope(timer, true);
  assert.equal(live.windowSec, 180);
  assert.ok(live.gain > 0 && live.gain < 0.5);
  timer.isRunning = false;
  assert.deepEqual(sleepEnvelope(timer, true), { ...live, windowSec: 0 });
  timer.progress = 1;
  assert.equal(sleepEnvelope(timer, true).gain, 0);
  assert.equal(sleepEnvelope(timer, false).gain, 1);
  timer.progress = 0;
  assert.equal(sleepEnvelope(timer, true).gain, 1);
});

// Exercise the actual worklet binary with the app's packer. No DOM or audio device required.
const module = await WebAssembly.compile(readFileSync('public/audio/sone-dsp.wasm'));
assert.deepEqual(WebAssembly.Module.imports(module), []);
const x = (await WebAssembly.instantiate(module)).exports;
assert.equal(x.wasm_abi_version(), SONE_DSP_ABI_VERSION);
const view = (ptr, n) => new Float32Array(x.memory.buffer, ptr, n);
const left = view(x.wasm_out_left_ptr(), 128);
const right = view(x.wasm_out_right_ptr(), 128);
const telemetry = view(x.wasm_packed_telemetry_ptr(), 16);
const config = view(x.wasm_packed_config_ptr(), PACKED_CONFIG_LENGTH);

function init(mix, sr = 48000, outputRoute = 'headphones', isPlaying = true) {
  assert.equal(x.wasm_init(sr, 42, 0), 0);
  packEngineConfig({
    mix, outputRoute, isPlaying, circadianPhase: 'day', masterWarmth: 0,
    sleepFadeGain: 1, sessionAgeSec: 0,
  }, config);
  x.wasm_commit_packed_config();
}

function render(frames, capture) {
  let peak = 0;
  for (let offset = 0; offset < frames; offset += 128) {
    const n = Math.min(128, frames - offset);
    x.wasm_render(n, 0);
    for (let i = 0; i < n; i++) {
      peak = Math.max(peak, Math.abs(left[i]), Math.abs(right[i]));
      if (capture) capture[offset + i] = left[i];
    }
  }
  x.wasm_refresh_telemetry();
  assert.equal(telemetry[14], 0, 'DSP fault count');
  assert.ok(peak < 1, 'finite, unclipped output');
  return peak;
}

test('recalled Lucid settings reach the engine unchanged', () => {
  const mix = cloneMixConfig(MODE_PRESETS['adhd-gamma']);
  mix.music.palette = 'hearth';
  mix.music.ambientChapter = 'felt-piano';
  mix.neural.rhythmLock = true;
  mix.noiseTone.meander = true;
  mix.binaural.deliveryMode = 'binaural';
  init(decodeMixFromHash(encodeMixToHash(mix)));
  assert.equal(config[I.palette], SONE_PALETTE.hearth);
  assert.equal(config[I.ambientChapter], SONE_CHAPTER['felt-piano']);
  assert.equal(config[I.neuralRhythmLock], 1);
  assert.equal(config[I.noiseMeander], 1);
  assert.equal(config[I.binauralDelivery], SONE_DELIVERY.binaural);
});

test('master mute silences both chimes, including ringing tails while paused', () => {
  for (const kind of [0, 1]) {
    init(MODE_PRESETS.pure, 48000, 'headphones', false);
    x.wasm_trigger_chime(kind);
    assert.ok(render(24000) > 0.01);
    config[I.masterVolume] = 0;
    x.wasm_commit_packed_config();
    render(12000); // drain the limiter and filters
    x.wasm_trigger_chime(kind);
    assert.ok(render(24000) < 1e-5);
    config[I.masterVolume] = 0.8;
    x.wasm_commit_packed_config();
    assert.ok(render(12000) < 1e-5, 'unmuting must not resurrect the cue');
  }
});

test('sleep fade reaches silence without UI ticks and resists late gain reset after stop', () => {
  for (const sr of [44100, 48000]) {
    init(MODE_PRESETS.pure, sr);
    assert.ok(render(sr) > 0.01);
    config[I.sleepRemainingSec] = 20;
    config[I.sleepWindowSec] = 20;
    x.wasm_commit_packed_config();
    render(sr * 20);
    config[I.isPlaying] = 0;
    config[I.sleepWindowSec] = 0;
    config[I.sleepFadeGain] = 0;
    x.wasm_commit_packed_config();
    assert.ok(render(sr / 100) < 1e-5, 'silent at deadline');
    config[I.sleepFadeGain] = 1;
    x.wasm_commit_packed_config();
    assert.ok(render(sr / 2) < 1e-5, 'no rebound');
    config[I.isPlaying] = 1;
    x.wasm_commit_packed_config();
    assert.ok(render(sr) > 0.01, 'new playback is audible');
  }
});

test('Lucid Auto delivers a 40 Hz stereo split except on known speakers, explicit choices win', () => {
  for (const [route, delivery, pulse] of [
    ['headphones', 'auto', false], ['auto', 'auto', false], ['phone', 'auto', true],
    ['speakers', 'auto', true], ['laptop', 'binaural', false], ['headphones', 'isochronic', true],
  ]) {
    const mix = cloneMixConfig(MODE_PRESETS['adhd-gamma']);
    mix.binaural.deliveryMode = delivery;
    init(decodeMixFromHash(encodeMixToHash(mix)), 48000, route);
    render(48000);
    assert.equal(telemetry[1], pulse ? SONE_DELIVERY.isochronic : SONE_DELIVERY.binaural);
    assert.ok(Math.abs(telemetry[4] - telemetry[3] - (pulse ? 0 : 40)) < 0.1);
  }
});

test('all six sample-backed layers survive same-rate and changed-rate graph rebuilds', () => {
  const frames = 96000;
  for (let index = 3; index <= 8; index++) {
    const mix = cloneMixConfig(MODE_PRESETS.pure);
    mix.noise.brown = 0;
    const key = SONE_ATMOS_ORDER[index];
    mix.noise[key] = 0.72;
    for (const rate of [44100, 48000]) {
      const outputs = [false, true].map(attach => {
        init(mix);
        if (attach) {
          const pcm = view(x.wasm_sample_stage_left_ptr(), frames);
          for (let i = 0; i < frames; i++) pcm[i] = 0.4 * Math.sin(i * 0.076);
          assert.equal(x.wasm_register_staged_sample(7, index, 1, 0, 48000, 1, frames), 0);
        }
        render(12000);
        assert.equal(x.wasm_set_sample_rate(rate), 0);
        render(rate * 2);
        const out = new Float32Array(rate);
        render(rate, out);
        return out;
      });
      const diff = outputs[0].reduce((sum, v, i) => sum + (v - outputs[1][i]) ** 2, 0);
      assert.ok(Math.sqrt(diff / rate) > 1e-5, key + ' lost sample at ' + rate);
    }
  }
});
