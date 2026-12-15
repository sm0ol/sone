import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { EmbedSlipView } from '../../src/components/EmbedSlipView';
import { RotaryInkDial } from '../../src/components/RotaryInkDial';
import { VerticalInkFader } from '../../src/components/VerticalInkFader';
import { HomeSounds } from '../../src/components/HomeSounds';
import { SanctuaryView } from '../../src/components/SanctuaryView';
import { MiniSlipPiP } from '../../src/components/MiniSlipPiP';
import { OpenBrainAudioEngine } from '../../src/audio/engine';
import { restoreTimerEngine } from '../../src/hooks/useTimer';
import { postNativeOpenHome, registerMacBridgeActions } from '../../src/native/macBridge';
import { consumeSharedMomentParams, sendSessionNotification } from '../../src/utils/pwa';
import { DspScopeBank } from '../../src/audio/scopeAdapter';
import { followMusic } from '../../src/lighting/musicResponse';
import { advanceMusicInk, createMusicInk, musicContour, musicEcho } from '../../src/lighting/musicInk';
import { inkContour, updateInkWeights } from '../../src/lighting/atmosphereInk';
import { computeCelestialState, getCelestialPresets, computeLocalSolarWindow } from '../../src/lighting/celestial';
import { buildMoonPhasePath, CelestialControl } from '../../src/components/CelestialControl';
import { ATMOSPHERE_KEYS, ATMOSPHERE_CATALOG, MODE_PRESETS, MAX_MIX_SOUNDS, changeMixSound, getSoundscapeBalance, limitMixSounds, mixSounds, soundLevels, soundscapePatch } from '../../src/types/audio';
import { cloneMixConfig, db } from '../../src/storage/db';
import { inflateSync } from 'node:zlib';
import { onRequest as renderSharedPage } from '../../functions/[[path]]';
import { slideIndex } from '../../src/components/modeSlide';
import { decodePrint, encodePrint, STROKE_POINTS } from '../../src/lighting/printCodec';
import { describeMix, mixImpression, mixSamples, shareMixUrl } from '../../src/lighting/mixIdentity';
import { LabModal } from '../../src/components/LabModal';
import { ExploreView } from '../../src/components/ExploreView';
import { EXPLORE_STYLES } from '../../src/audio/styleCatalog';
import { Music } from '../../src/components/lab/Music';
import { Depth } from '../../src/components/lab/Depth';
import { SoundDetail, SoundPicker, sounds } from '../../src/components/lab/Atmospheres';
import { ConcentricPlaySeal } from '../../src/components/ConcentricPlaySeal';
import { SavedMixSlip } from '../../src/components/SavedMixSlip';
import { LedgerSheet, SealDetail } from '../../src/components/LedgerSheet';
import { mergeSyncSnapshots, SYNC_MAX_SESSIONS, encryptSyncSnapshot } from '../../src/storage/sync';
import {
  sanitizeAudioMixConfig, encodeMixToHash, decodeMixFromHash, mixKey,
  sanitizeSession, mergeStoredSessions, atCurrentVolume,
} from '../../src/storage/durability';
import { completionAction, creditedSeconds, followsPlayback } from '../../src/audio/sessionPolicy';
import { sleepEnvelope } from '../../src/audio/sleepEnvelope';
import {
  packEngineConfig, PACKED_CONFIG_LENGTH, PACKED_CONFIG_INDEX as I,
  SONE_DSP_ABI_VERSION, SONE_ATMOS_ORDER, SONE_CHAPTER, SONE_DELIVERY, SONE_PALETTE,
} from '../../src/audio/wasmConfigPack';


test('Tune opens on progressive-disclosure sound list with inline volume and Adjust All at top', () => {
  const config = cloneMixConfig(MODE_PRESETS.focus);
  const render = (cfg, extra = {}) => renderToStaticMarkup(createElement(LabModal, {
    open: true, inlinePage: true, config: cfg, selectedSounds: mixSounds(cfg, ['fire', 'white', 'thunder']),
    presets: [], isPlaying: false, onOpenExplore() {}, ...extra,
  }));
  const steady = render(config);
  assert.deepEqual([...sounds].sort(), [...ATMOSPHERE_KEYS].sort());
  assert.match(steady, /Tune/);
  assert.match(steady, /Change style/);
  assert.match(steady, /Adjust All Sounds/);
  assert.ok(steady.indexOf('Adjust All Sounds') < steady.indexOf('class="lab-sound-list"'));
  for (const name of ['Rain', 'Brown noise', 'Pink noise']) {
    assert.ok(steady.includes('aria-label="' + name + ' volume"'));
  }
  assert.doesNotMatch(steady, /Fire volume|Lo-Fi Controls|type="text"/);
  const pure = render(cloneMixConfig(MODE_PRESETS.pure));
  assert.ok(pure.includes('aria-label="Brown noise volume"'));
  assert.doesNotMatch(pure, /lab-tabs|Music volume|Focus tone|More depth controls/);
  const empty = cloneMixConfig(MODE_PRESETS.pure);
  empty.noise.brown = 0;
  assert.match(render(empty), /Add sound/);
  assert.match(steady, /lab-tabs.*Sounds.*Music.*Depth/);
  assert.match(steady, /Swap Rain.*Rain settings.*Remove Rain/);
  assert.match(steady, /Brightness.*Motion/);
  assert.match(steady, /I don&#x27;t know what I&#x27;m doing/);
  assert.doesNotMatch(steady, /Edit sounds|Add sound|Music volume/);
  assert.match(steady, /<header[^>]*>.*Saved mixes.*<\/header>/);
  assert.doesNotMatch(steady.match(/<header.*?<\/header>/)[0], /Undo/);
  assert.match(steady, /<footer.*Undo.*Hold to compare.*Save mix.*<\/footer>/);
});

test('Explore style catalog produces valid 5-mode packs with noise-only Pure and <= 3 layers', () => {
  assert.equal(EXPLORE_STYLES.length, 5);
  const modes = ['pure', 'relax', 'focus', 'adhd-beta', 'adhd-gamma'];
  for (const style of EXPLORE_STYLES) {
    assert.ok(style.choices.length >= 4);
    for (const choice of style.choices) {
      const pack = choice.buildPack();
      for (const mode of modes) {
        const cfg = pack[mode];
        assert.equal(cfg.mode, mode);
        assert.ok(mixSounds(cfg).length <= MAX_MIX_SOUNDS, `${choice.id}/${mode} exceeds 3 sounds`);
        assert.ok(mixSounds(cfg).length >= 1, `${choice.id}/${mode} has no sound`);
      }
      assert.equal(pack.pure.binaural.enabled, false);
      assert.equal(pack.pure.neural.enabled, false);
    }
  }
  const exploreHtml = renderToStaticMarkup(createElement(ExploreView, {
    onSelectChoice() {}, onDismiss() {}, canDismiss: true,
  }));
  assert.match(exploreHtml, /What do you want to hear\?/);
  assert.match(exploreHtml, /Lo-Fi Beats.*Ambient &amp; Calm.*Piano &amp; Acoustic.*Rain &amp; Nature.*White &amp; Brown Noise/);
  assert.doesNotMatch(exploreHtml, /Rhodes|Boom-bap|SMR/i);
});

test('Lab swaps preserve the Home slot, level and mute state through storage and sharing', () => {
  const mix = cloneMixConfig(MODE_PRESETS.focus);
  const order = ['rain', 'pink', 'brown'];
  const next = changeMixSound(mix, order, 'pink', 'waves');
  assert.equal(next.noise.waves, mix.noise.pink);
  assert.equal(next.noise.pink, 0);
  assert.equal(changeMixSound(mix, order, null, 'fire'), mix);
  assert.equal(changeMixSound(mix, order, 'rain', 'brown'), mix);
  const muted = { ...next, ...soundLevels(next, { waves: 0 }) };
  const swapped = changeMixSound(muted, mixSounds(muted), 'waves', 'fire');
  for (const restore of [cloneMixConfig, sanitizeAudioMixConfig, m => decodeMixFromHash(encodeMixToHash(m))]) {
    assert.deepEqual(mixSounds(restore(next)), ['rain', 'waves', 'brown']);
    const result = restore(swapped);
    assert.deepEqual(mixSounds(result), ['rain', 'fire', 'brown']);
    assert.equal(result.noise.fire, 0);
    assert.deepEqual(result.mutedSounds, { fire: mix.noise.pink });
  }
  const removed = changeMixSound(swapped, mixSounds(swapped), 'fire', null);
  assert.deepEqual(mixSounds(removed), ['rain', 'brown']);
  assert.equal(removed.mutedSounds, undefined);
  const added = changeMixSound(removed, mixSounds(removed), null, 'wind');
  assert.deepEqual(mixSounds(added), ['rain', 'brown', 'wind']);
  assert.ok(added.noise.wind > 0);
  assert.deepEqual(sanitizeAudioMixConfig({ ...mix, soundOrder: ['rain', 'junk', 'rain', 'pink', 'brown', 'fire'] }).soundOrder, order);
});

test('all defaults fit one Home row and Drift drops Vinyl only', () => {
  assert.equal(MAX_MIX_SOUNDS, 3);
  for (const mix of Object.values(MODE_PRESETS)) {
    assert.equal(limitMixSounds(mix), mix);
    const selected = mixSounds(mix, ['white', 'fire', 'wind']);
    assert.ok(selected.length <= MAX_MIX_SOUNDS);
    assert.deepEqual(selected.slice().sort(), sounds.filter(key => mix.noise[key] > 0).sort());
    const html = renderToStaticMarkup(createElement(SoundPicker, { selected, replacing: true }));
    assert.equal(html.match(/<button/g).length, sounds.length - selected.length);
    for (const key of sounds) assert.equal(html.includes(ATMOSPHERE_CATALOG[key].cue), !selected.includes(key));
    assert.doesNotMatch(html, /lab-columns|Swipe|role="switch"/);
    const home = renderToStaticMarkup(createElement(HomeSounds, { selected, config: mix }));
    assert.equal(home.match(/role="slider"/g).length, selected.length);
    assert.doesNotMatch(home, /Next sound|Previous sound/);
  }
  assert.deepEqual(mixSounds(MODE_PRESETS.relax), ['brown', 'rain', 'pink']);
  assert.equal(MODE_PRESETS.relax.noise.vinyl, 0);
  assert.equal(MODE_PRESETS['adhd-beta'].noise.vinyl, 0.12);
  assert.equal(MODE_PRESETS['adhd-gamma'].noise.vinyl, 0.1);
  assert.equal(renderToStaticMarkup(createElement(HomeSounds, { selected: [], config: MODE_PRESETS.pure })), '');
  const baseProps = {
    config: MODE_PRESETS.pure,
    telemetry: {
      isPlaying: false, leftEarHz: 0, rightEarHz: 0, activeCarrierHz: 174, activeBeatHz: 0,
      activeDeliveryMode: 'binaural', audioOutputRoute: 'headphones', musicalRootHz: 174,
      currentChordName: '', sampleKitLoaded: false, macroPhaseLabel: '',
      sessionArc: { active: false, phase: 'steady', phaseLabel: '', currentBeatHz: 0, targetBeatHz: 0, progress: 0 },
      leftAnalyser: null, rightAnalyser: null, masterAnalyser: null,
    },
    isPlaying: false,
    timerState: {
      mode: 'infinite', phase: 'work', isRunning: false, durationMinutes: 25, breakMinutes: 5,
      totalSec: 0, remainingSec: 0, elapsedSec: 0, progress: 0, completedCycles: 0, formattedTime: '25:00',
    },
    completedSessions: [],
    completedPomodoros: 0,
    onTogglePlay() {}, onSelectMode() {}, onNextVariation() {}, onSoundscapeBalanceChange() {},
    onDepthChange() {}, onNoiseWarmthChange() {}, onNoiseMotionChange() {}, onNoiseChange() {},
    onMasterVolumeChange() {}, onTimerModeChange() {}, onDurationChange() {}, onTimerToggle() {},
    onTimerReset() {}, onSkipPhase() {}, onOpenLab() {}, onOpenLedger() {},
  };
  const noSounds = renderToStaticMarkup(createElement(SanctuaryView, { ...baseProps, selectedSounds: [] }));
  assert.doesNotMatch(noSounds, /Add sounds in the Lab/);
  assert.match(noSounds, /class="home-faders" data-empty="true"/);
  assert.equal(noSounds.match(/home-divider/g).length, 1);
  const oneSound = renderToStaticMarkup(createElement(SanctuaryView, { ...baseProps, selectedSounds: ['brown'] }));
  assert.doesNotMatch(oneSound, /data-empty="true"/);
  assert.equal(oneSound.match(/home-divider/g).length, 2);
});

test('older mixes play their three loudest layers without modifying the source', () => {
  const drift = cloneMixConfig(MODE_PRESETS.relax);
  const old = { ...drift, noise: { ...drift.noise, vinyl: 0.06 } };
  const link = encodeMixToHash(old);
  const recalled = limitMixSounds(decodeMixFromHash(link));
  assert.deepEqual(recalled.noise, drift.noise);
  assert.equal(mixKey(recalled), mixKey(drift));
  assert.equal(decodeMixFromHash(link).noise.vinyl, 0.06);
  assert.equal(old.noise.vinyl, 0.06);
  const saved = { ...old, mutedSounds: { fire: 0.5 }, noise: { ...old.noise, wind: 0.5 } };
  const live = limitMixSounds(saved);
  assert.deepEqual(mixSounds(live), ['rain', 'pink', 'wind']);
  assert.equal(live.noise.brown, 0);
  assert.equal(live.noise.vinyl, 0);
  assert.deepEqual(saved.mutedSounds, { fire: 0.5 });
  assert.equal(saved.noise.brown, 0.08);
});

test('mute keeps a slider in place through save and recall while removal clears it', () => {
  const mix = cloneMixConfig(MODE_PRESETS.focus);
  const before = mixSounds(mix);
  const muted = { ...mix, ...soundLevels(mix, { rain: 0 }) };
  assert.equal(muted.noise.rain, 0);
  for (const restored of [cloneMixConfig(muted), sanitizeAudioMixConfig(muted), decodeMixFromHash(encodeMixToHash(muted))]) {
    assert.deepEqual(mixSounds(restored), before);
    assert.equal(restored.mutedSounds.rain, mix.noise.rain);
    const unmuted = { ...restored, ...soundLevels(restored, { rain: restored.mutedSounds.rain }) };
    assert.equal(mixKey(unmuted), mixKey(mix));
    const removed = { ...restored, ...soundLevels(restored, { rain: 0 }, 'remove') };
    assert.deepEqual(mixSounds(removed), before.filter(k => k !== 'rain'));
    assert.equal(removed.mutedSounds, undefined);
  }
  assert.deepEqual(mixSounds(MODE_PRESETS.pure), ['brown']);
  assert.equal(sanitizeAudioMixConfig({ ...mix, mutedSounds: { rain: 0.6, fake: 1 } }).mutedSounds, undefined);
});

test('Lab keeps local sound settings and their opening values distinct from the whole mix', () => {
  const original = cloneMixConfig(MODE_PRESETS.focus);
  const mix = cloneMixConfig(original);
  mix.noiseTone.warmth = 0.12;
  mix.noiseTone.perSound.rain = { tone: 0.38, motion: 0.22 };
  mix.noise.rain = 0.32;
  const detail = renderToStaticMarkup(createElement(SoundDetail, { mix, original, sound: 'rain', swap() {}, remove() {} }));
  assert.match(detail, /Rain against glass.*Swap.*Remove Rain/);
  assert.doesNotMatch(detail, /aria-label="Volume"/);
  assert.match(detail, /aria-label="Brightness" aria-valuetext="38%"/);
  assert.match(detail, /aria-label="Motion" aria-valuetext="22%"/);
  assert.doesNotMatch(detail, /12%/);
});

test('Lab surfaces relevant music settings and keeps the same soundscape endpoints as Home', () => {
  const original = cloneMixConfig(MODE_PRESETS.focus);
  const mix = cloneMixConfig(original);
  const render = () => renderToStaticMarkup(createElement(Music, { original, mix }));
  assert.match(render(), /Instruments.*Auto.*Tide.*Felt.*Hearth.*Lattice.*Ember.*Halo.*Nocturne.*Music volume.*Soundscape/);
  assert.equal(render().match(/aria-pressed="true"/g).length, 1);
  assert.match(render(), /<details.*More music controls.*aria-label="Tempo"/);
  for (const [position, expected] of [[0.04, 0], [0.05, 0.05], [0.95, 0.95], [0.96, 1]]) {
    Object.assign(mix.music, soundscapePatch(position));
    assert.equal(getSoundscapeBalance(mix), expected);
    assert.equal(render().split('<details')[0].includes('Drums'), expected > 0);
    assert.equal(render().includes('Ambient texture'), expected < 1);
    assert.equal(render().includes('Drum pattern'), expected > 0);
  }
  mix.music.drumsEnabled = false;
  assert.doesNotMatch(render(), /Drum pattern/);
  assert.doesNotMatch(render().split('<details')[0], /type="range".*aria-label="Tempo"/);
});

test('Depth explains the Home dial and gates controls for muted effects', () => {
  const original = cloneMixConfig(MODE_PRESETS.focus);
  const mix = cloneMixConfig(original);
  const render = advanced => {
    const html = renderToStaticMarkup(createElement(Depth, { mix, original, telemetry: {} }));
    return advanced ? html : html.split('<details')[0];
  };
  assert.match(render(false), /Tone delivery.*Auto.*Headphones.*Speakers/);
  assert.match(render(false), /Depth dial on Home/);
  assert.doesNotMatch(render(false), /aria-label="Beat rate"/);
  assert.match(render(true), /aria-label="Beat rate"/);
  mix.binaural.enabled = false;
  mix.music.volume = 0;
  assert.doesNotMatch(render(true), /Beat rate|Pulse speed|Stereo sway/);
  assert.doesNotMatch(render(false), /Tone delivery|aria-label="Music pulse"/);
});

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

test('Pomodoro recovery preserves long breaks, short breaks and custom durations', () => {
  for (const [completedCycles, breakMinutes, target] of [
    [0, 5, 5], [3, 5, 5], [4, 5, 15], [5, 5, 5], [8, 20, 20],
  ]) {
    const timer = { mode: 'pomodoro', phase: 'break', durationMinutes: 25,
      completedCycles, breakMinutes, remainingSec: target * 60 - 90, running: true, held: false };
    const restored = restoreTimerEngine(timer, 100);
    assert.equal(restored.completedCycles, completedCycles);
    assert.equal(restored.accumulatedMs, 90_000);
    assert.equal(restored.breakMinutes, breakMinutes);
    const work = restoreTimerEngine({ ...timer, phase: 'work', remainingSec: 1200 }, 200);
    assert.equal(work.accumulatedMs, 300_000);
  }
});

test('the native bridge can restore a session before accepting silent transports', () => {
  const previous = globalThis.window;
  const calls = [];
  globalThis.window = {
    __SONE_PLATFORM__: 'ios',
    webkit: { messageHandlers: { sone: { postMessage: ({ type }) => {
      if (type === 'ready') window.__soneBridge.restoreSession({ mode: 'pure' }, { held: true });
    } } } },
  };
  try {
    const cleanup = registerMacBridgeActions({
      restoreSession: (mix, timer) => calls.push([mix.mode, timer.held]),
      pause: silent => calls.push(['pause', silent]),
    });
    window.__soneBridge.pause(true);
    assert.deepEqual(calls, [['pure', true], ['pause', true]]);
    cleanup();
    assert.equal(window.__soneBridge, undefined);
  } finally {
    if (previous === undefined) delete globalThis.window;
    else globalThis.window = previous;
  }
});

test('macOS and iOS receive the same top-level notification with its silent flag', async () => {
  const previous = globalThis.window;
  try {
    for (const platform of ['macos', 'ios']) {
      const messages = [];
      globalThis.window = { __SONE_PLATFORM__: platform,
        webkit: { messageHandlers: { sone: { postMessage: m => messages.push(m) } } } };
      for (const silent of [true, false]) {
        const notification = { title: 'Work session complete', body: '15m break started', silent };
        await sendSessionNotification(notification);
        assert.deepEqual(messages.shift(), { type: 'notify', ...notification });
      }
      assert.equal(messages.length, 0);
    }
  } finally {
    if (previous === undefined) delete globalThis.window;
    else globalThis.window = previous;
  }
});

test('Pure countdowns remain visible in embeds and picture-in-picture', () => {
  for (const Player of [EmbedSlipView, MiniSlipPiP]) {
    const props = { config: MODE_PRESETS.pure, isPlaying: true };
    const timerState = { mode: 'countdown', isRunning: true, formattedTime: '12:34' };
    const timed = renderToStaticMarkup(createElement(Player, { ...props, timerState }));
    assert.match(timed, />12:34</);
    assert.doesNotMatch(timed, /aria-label="Next variation"/);
    const continuous = renderToStaticMarkup(createElement(Player, {
      ...props, timerState: { ...timerState, mode: 'infinite' },
    }));
    assert.match(continuous, />∞</);
    assert.doesNotMatch(continuous, /12:34/);
  }
});

test('embed links retain mode and timer on reload and ignore unknown mode names', () => {
  const previous = globalThis.window;
  const location = { pathname: '/embed/', search: '?mode=Lucid&timer=50' };
  try {
    globalThis.window = { location };
    assert.deepEqual(consumeSharedMomentParams(), { mode: 'adhd-gamma' });
    assert.equal(location.search, '?mode=Lucid&timer=50');
    location.search = '?mode=constructor';
    assert.equal(consumeSharedMomentParams(), null);
  } finally {
    if (previous === undefined) delete globalThis.window;
    else globalThis.window = previous;
  }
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

test('each Pure layer leaves a distinct, finite ink contour', () => {
  const silent = Object.fromEntries(ATMOSPHERE_KEYS.map(k => [k, 0]));
  const signatures = new Set();
  for (const key of ATMOSPHERE_KEYS) {
    const weights = { ...silent };
    updateInkWeights(weights, { ...silent, [key]: 0.3 }, Infinity);
    const points = Array.from({ length: 129 }, (_, i) => inkContour(weights, i / 128, 0.8));
    assert.ok(points.every(Number.isFinite), key);
    assert.ok(Math.max(...points.map(Math.abs)) > 0.1, key);
    signatures.add(points.map(y => y.toFixed(3)).join(','));
  }
  assert.equal(signatures.size, ATMOSPHERE_KEYS.length);
  assert.equal(inkContour(silent, 0.25, 1), 0);
});

test('changing a Pure mix blends the ink by level, independently of frame rate', () => {
  const silent = Object.fromEntries(ATMOSPHERE_KEYS.map(k => [k, 0]));
  const mix = Object.freeze({ ...silent, brown: 0.75, rain: 0.25 });
  const weights = { ...silent };
  updateInkWeights(weights, mix, 32);
  assert.ok(weights.brown > 0 && weights.brown < 0.75);
  const faster = { ...silent };
  updateInkWeights(faster, mix, 16);
  updateInkWeights(faster, mix, 16);
  assert.ok(Math.abs(faster.brown - weights.brown) < 1e-12);
  updateInkWeights(weights, mix, Infinity);
  const brown = inkContour({ ...silent, brown: 1 }, 0.31, 2);
  const rain = inkContour({ ...silent, rain: 1 }, 0.31, 2);
  assert.ok(Math.abs(inkContour(weights, 0.31, 2) - (0.75 * brown + 0.25 * rain)) < 1e-12);
  updateInkWeights(weights, silent, Infinity);
  assert.deepEqual(weights, silent);
});

test('both header triggers start at the left crescent throughout the night', () => {
  for (const minute of [21 * 60 + 11, 0, 4 * 60]) {
    const celestial = computeCelestialState(minute, new Date(2026, 11, 11));
    assert.equal(celestial.body, 'moon');
    for (const compact of [false, true]) {
      const html = renderToStaticMarkup(createElement(CelestialControl, { celestial, compact }));
      assert.ok(html.includes(`d="${buildMoonPhasePath(0)}"`), `minute ${minute}, compact ${compact}`);
      assert.ok(html.includes('transform="rotate(-18.00 8 8)"'));
    }
  }
});

test('label pigments stay legible against base paper through the solar cycle', () => {
  function luminance(hex) {
    const [r, g, b] = hex.slice(1).match(/../g).map(pair => {
      const c = parseInt(pair, 16) / 255;
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }
  const date = new Date(2026, 5, 21);
  for (let minute = 0; minute < 1440; minute++) {
    const sky = computeCelestialState(minute, date);
    for (const key of ['ink', 'inkMuted', 'inkFaint', 'accent', 'rust']) {
      const contrast = (luminance(sky.paperBase) + 0.05) / (luminance(sky[key]) + 0.05);
      assert.ok(contrast >= 4.5, `${key} at minute ${minute}: ${contrast} on ${sky.paperBase}`);
    }
  }
});

test('Dawn and Golden Hour render distinct palettes, beams, and woodblock sky glyphs across seasons', () => {
  for (const date of [new Date(2026, 5, 21), new Date(2026, 11, 21)]) {
    const solar = computeLocalSolarWindow(date);
    const presets = Object.fromEntries(getCelestialPresets(solar).map(p => [p.id, p.minutes]));
    const dawn = computeCelestialState(presets.dawn, date);
    const noon = computeCelestialState(presets.noon, date);
    const golden = computeCelestialState(presets.golden, date);

    assert.equal(dawn.paperBase, '#e8dfe2');
    assert.equal(golden.paperBase, '#e6cfa8');
    assert.notEqual(dawn.sunBeam.glowRgba, golden.sunBeam.glowRgba);
    assert.notEqual(dawn.sunBeam.penumbraRgba, golden.sunBeam.penumbraRgba);

    const dawnHtml = renderToStaticMarkup(createElement(CelestialControl, { celestial: dawn, compact: false }));
    const noonHtml = renderToStaticMarkup(createElement(CelestialControl, { celestial: noon, compact: false }));
    const goldenHtml = renderToStaticMarkup(createElement(CelestialControl, { celestial: golden, compact: false }));

    assert.match(dawnHtml, /data-sun-dawn="" opacity="1\.000"/);
    assert.match(dawnHtml, /data-sun-golden="" opacity="0\.000"/);
    assert.match(noonHtml, /data-sun-zenith="" opacity="1\.000"/);
    assert.match(goldenHtml, /data-sun-golden="" opacity="1\.000"/);
    assert.match(goldenHtml, /data-sun-dawn="" opacity="0\.000"/);
  }
});

test('sun glyph never double-exposes zenith and horizon silhouettes at any minute of the day', () => {
  for (const date of [new Date(2026, 5, 21), new Date(2026, 11, 15)]) {
    for (let minute = 0; minute < 1440; minute += 5) {
      const celestial = computeCelestialState(minute, date);
      if (celestial.body !== 'sun') continue;
      const html = renderToStaticMarkup(createElement(CelestialControl, { celestial, compact: false }));
      const opacities = [
        html.match(/data-sun-zenith="" opacity="([^"]+)"/)?.[1],
        html.match(/data-sun-dawn="" opacity="([^"]+)"/)?.[1],
        html.match(/data-sun-golden="" opacity="([^"]+)"/)?.[1],
      ];
      assert.equal(
        opacities.filter((v) => v === '1.000').length,
        1,
        `expected exactly one visible sun silhouette at ${minute} (${celestial.phaseLabel}), got ${opacities.join('/')}`,
      );
      assert.equal(
        opacities.filter((v) => v === '0.000').length,
        2,
        `expected two hidden sun silhouettes at ${minute} (${celestial.phaseLabel}), got ${opacities.join('/')}`,
      );
    }
  }
});

test('music waves stay smooth through abrupt volume changes at 30 fps', () => {
  for (const mode of ['relax', 'focus', 'adhd-beta', 'adhd-gamma']) {
    const ink = createMusicInk(MODE_PRESETS[mode]);
    const previous = Array.from({ length: 160 }, (_, i) => musicContour(ink, i / 159));
    for (let frame = 0; frame < 300; frame++) {
      const energy = frame % 2 ? 0 : 1;
      advanceMusicInk(ink, MODE_PRESETS[mode], energy, 1000 / 30);
      for (let i = 0; i < previous.length; i++) {
        const u = i / 159;
        const next = musicContour(ink, u);
        // 190px Sanctuary canvas at the default 27% amplitude.
        assert.ok(Math.abs(next - previous[i]) * 190 * 0.27 < 2.5, mode);
        assert.ok(Math.abs(next) < 1 && Math.abs(musicEcho(ink, u)) < 0.4);
        previous[i] = next;
      }
    }
  }
});

test('music ink responds to level without shifting phase or depending on frame rate', () => {
  const quiet = createMusicInk(MODE_PRESETS.relax);
  const loud = createMusicInk(MODE_PRESETS.relax);
  const fast = createMusicInk(MODE_PRESETS.relax);
  for (let i = 0; i < 60; i++) {
    advanceMusicInk(quiet, MODE_PRESETS.relax, 0, 1000 / 30);
    advanceMusicInk(loud, MODE_PRESETS.relax, 1, 1000 / 30);
    for (let j = 0; j < 4; j++) advanceMusicInk(fast, MODE_PRESETS.relax, 1, 1000 / 120);
  }
  assert.equal(quiet.phase, loud.phase);
  assert.ok(Math.abs(musicContour(loud, 0.5)) > Math.abs(musicContour(quiet, 0.5)));
  assert.ok(Math.abs(musicContour(loud, 0.5) - musicContour(fast, 0.5)) < 1e-12);
  const phase = loud.phase;
  advanceMusicInk(loud, MODE_PRESETS['adhd-gamma'], 0, 1000 / 30);
  assert.ok(loud.phase > phase && loud.phase - phase < 0.04);
  assert.ok(loud.weights.relax > 0 && loud.weights['adhd-gamma'] > 0);
});

test('music modes have different motion even with no added atmospheres', () => {
  const isolate = mode => ({
    ...MODE_PRESETS[mode], noise: Object.fromEntries(ATMOSPHERE_KEYS.map(key => [key, 0])),
  });
  const drift = isolate('relax');
  const steady = isolate('focus');
  const lucid = isolate('adhd-gamma');
  const tide = createMusicInk(drift);
  const standing = createMusicInk(steady);
  const ripples = createMusicInk(lucid);
  const heights = [];
  for (let i = 0; i < 300; i++) {
    advanceMusicInk(tide, drift, 0.5, 1000 / 30);
    advanceMusicInk(standing, steady, 0.5, 1000 / 30);
    advanceMusicInk(ripples, lucid, 0.5, 1000 / 30);
    heights.push(musicContour(tide, 0.5));
    assert.equal(musicContour(standing, 0.5), 0, 'Steady keeps its central crossing');
    const center = 0.5 + 0.22 * Math.sin(ripples.swell) / (2 * Math.PI);
    const left = musicContour(ripples, center - 0.16);
    const right = musicContour(ripples, center + 0.16);
    assert.ok(Math.abs(left - right) < 1e-10, 'Lucid moves outward on both sides');
  }
  assert.ok(Math.max(...heights) - Math.min(...heights) > 0.7, 'Drift rolls through the center');

  const pulse = isolate('adhd-beta');
  const pair = createMusicInk(pulse);
  assert.ok(musicContour(pair, 0.43) > musicContour(pair, 0.5));
  assert.ok(musicContour(pair, 0.58) > musicContour(pair, 0.5));
  const faster = createMusicInk(pulse);
  const doubleTime = { ...pulse, music: { ...pulse.music, bpm: pulse.music.bpm * 2 } };
  for (let i = 0; i < 45; i++) {
    advanceMusicInk(pair, pulse, 0.5, 1000 / 30);
    advanceMusicInk(faster, doubleTime, 0.5, 1000 / 30);
  }
  assert.ok(Math.abs(musicContour(pair, 0.47) - musicContour(faster, 0.47)) > 0.04);
});

test('music ink follows the mix without snapping to a new level', () => {
  const base = MODE_PRESETS.focus;
  const ink = createMusicInk(base);
  const changed = { ...base, music: { ...base.music, source: 'lofi' },
    neural: { ...base.neural, depth: 0.78 }, noise: { ...base.noise, rain: 0.6 } };
  advanceMusicInk(ink, changed, 0.2, 33);
  const target = createMusicInk(changed);
  assert.ok(ink.layers.rain > base.noise.rain && ink.layers.rain < target.layers.rain);
  assert.ok(ink.balance > base.music.hybridBalance && ink.balance < 1);
  assert.ok(ink.depth > createMusicInk(base).depth && ink.depth < target.depth);
});

test('dials use descriptive positions and only faders render percentage readouts', () => {
  const props = { label: 'Warmth', value: 0.8, onChange() {} };
  const dial = renderToStaticMarkup(createElement(RotaryInkDial, {
    ...props, leftLabel: 'Deep', rightLabel: 'Bright',
  }));
  assert.match(dial, /aria-valuetext="Toward Bright"/);
  assert.doesNotMatch(dial, /sone-readout|\d%/);
  const fader = renderToStaticMarkup(createElement(VerticalInkFader, { ...props, label: 'Rain' }));
  assert.match(fader, /sone-readout[^>]*>80%/);
});

test('native and web scope frames carry the same music detail without altering PCM', () => {
  const bank = new DspScopeBank();
  const samples = new Float32Array(512).fill(0.25);
  const meters = Float32Array.from({ length: 10 }, (_, i) => (i + 1) / 16);
  const pcm = Buffer.alloc(512 * 4 + 20);
  pcm.fill(Buffer.from([0, 32]), 0, 2048);
  meters.forEach((m, i) => pcm.writeInt16LE(m * 32768, 2048 + i * 2));
  const master = bank.masterAnalyser;
  bank.pushBase64Int16Stereo(pcm.toString('base64'));
  const output = new Float32Array(512);
  master.getFloatTimeDomainData(output);
  assert.deepEqual(output, samples);
  assert.deepEqual(master.musicMeters, meters);
  bank.pushBase64Int16Stereo(pcm.subarray(0, 2048).toString('base64'));
  assert.equal(master.musicMeters, undefined);
  const transferred = meters.slice();
  bank.pushFloatStereo(samples, samples, transferred);
  transferred.fill(0);
  assert.deepEqual(master.musicMeters, meters);
});

test('the DSP reports played chords through a loud noise bed and sleeps without scope polls', () => {
  const mix = cloneMixConfig(MODE_PRESETS.relax);
  mix.music.ambientChapter = 'felt-piano';
  mix.noise.brown = 1;
  const meters = view(x.wasm_music_meters_ptr(), 10);
  init(mix);
  let chord = false;
  let bands = false;
  for (let i = 0; i < 250; i++) {
    x.wasm_refresh_scope(512);
    bands ||= meters.slice(0, 4).every(v => v > 0);
    chord ||= meters.slice(4, 9).filter(v => v > 0.08).length >= 2;
    if (bands && chord) break;
    render(1920);
  }
  assert.ok(bands && chord);
  render(48000);
  x.wasm_refresh_scope(512);
  assert.ok(meters.every(v => v === 0));
  mix.music.volume = 0;
  init(mix);
  x.wasm_refresh_scope(512);
  assert.ok(render(9600) > 0.01);
  x.wasm_refresh_scope(512);
  assert.ok(meters.every(v => v === 0), 'brown noise must not trigger music events');
});

test('Lucid reacts to voicing, timbre and crescendos at identical master volume', () => {
  const mix = MODE_PRESETS['adhd-gamma'];
  const samples = new Float32Array(512);
  function trace(meters, frames = 4) {
    const ink = createMusicInk(mix);
    for (let frame = 0; frame < frames; frame++) {
      followMusic(ink.live, samples, meters, 0.08, 1000 / 30);
      advanceMusicInk(ink, mix, 0.42, 1000 / 30);
    }
    return Array.from({ length: 160 }, (_, i) =>
      musicContour(ink, i / 159) * 51.3 * Math.sin(i / 159 * Math.PI) ** 0.62);
  }
  const difference = (a, b) => Math.max(...a.map((y, i) => Math.abs(y - b[i])));
  const height = a => Math.sqrt(a.reduce((sum, y) => sum + y * y, 0) / a.length);
  const bed = [0.03, 0.02, 0.01, 0.005, 0, 0, 0, 0, 0, 0];
  const chord = [...bed];
  chord[5] = 0.24;
  chord[6] = 0.38;
  assert.ok(difference(trace(bed), trace(chord)) > 12, 'visible within 133 ms');
  assert.ok(difference(trace(chord), trace([...bed.slice(0, 7), 0.38, 0.24, 0])) > 12);
  assert.ok(difference(trace(bed), trace([...bed.slice(0, 9), 0.35])) > 7);
  assert.ok(difference(trace([0.04, 0, 0, 0]), trace([0, 0, 0, 0.04])) > 12);
  assert.ok(height(trace(bed, 30)) > 1.4 * height(trace(bed.map(v => v * 0.1), 30)));
});

test('a mix has the same ink after saving, renaming, favoriting and changing volume', () => {
  const config = cloneMixConfig(MODE_PRESETS.pure);
  config.noise.rain = 0.08;
  assert.equal(describeMix(config), 'Brown noise, soft rain');
  const original = mixImpression(config);
  const recalled = decodeMixFromHash(encodeMixToHash(config));
  recalled.masterVolume = 0;
  assert.equal(mixKey(recalled), mixKey(config));
  assert.deepEqual(mixImpression(recalled), original);
  recalled.noise.rain = 0.75;
  assert.notDeepEqual(mixImpression(recalled), original);
  const lines = Object.values(MODE_PRESETS).map(mix => mixImpression(mix)[0]);
  assert.equal(new Set(lines).size, lines.length);
  for (const line of lines) assert.doesNotMatch(line, /NaN|Infinity/);

  const slip = (name, favorite) => renderToStaticMarkup(createElement(SavedMixSlip, {
    preset: { name, favorite, config, createdAt: 1797033600000 },
  }));
  const html = slip('Front Range', true);
  assert.match(html, /Load Front Range, Brown noise, soft rain/);
  assert.match(html, /aria-pressed="true"/);
  assert.ok(html.includes(original[0]) && slip('Rain', false).includes(original[0]));
});

function testSeal(mix = cloneMixConfig(MODE_PRESETS.pure)) {
  return {
    mode: mix.mode, source: mix.music.source, binauralHz: 0, startedAt: 1797033600000,
    endedAt: 1797035100000, durationSec: 1500, completed: true, stampSeed: 147,
    waveSignature: Array.from({ length: 24 }, (_, i) => Math.sin(i * 0.3)),
    timerMode: 'infinite', cycleNumber: 1, mixHash: encodeMixToHash(mix), mixName: 'Front Range',
  };
}

test('a seal owns its mix and replay keeps the current volume, including silence', () => {
  const config = cloneMixConfig(MODE_PRESETS.focus);
  config.music.palette = 'felt';
  config.noiseTone.perSound.vinyl = { motion: 0.37 };
  const seal = sanitizeSession(JSON.parse(JSON.stringify(testSeal(config))));
  config.music.palette = 'halo';
  const mix = decodeMixFromHash(seal.mixHash);
  assert.equal(mix.music.palette, 'felt');
  assert.equal(mix.noiseTone.perSound.vinyl.motion, 0.37);
  for (const masterVolume of [0, 0.115, 1]) {
    const restored = atCurrentVolume(mix, { ...config, masterVolume });
    assert.equal(restored.masterVolume, masterVolume);
    assert.equal(mixKey(restored), mixKey(mix));
  }
  assert.match(describeMix(mix), /Felt piano and cello/);
});

test('only seals with a valid matching mix offer Listen again', () => {
  const detail = session => renderToStaticMarkup(createElement(SealDetail, {
    selection: { session, seed: 147, ordinal: 1 }, backLabel: 'seals',
  }));
  const seal = testSeal();
  const html = detail(sanitizeSession(seal));
  assert.match(html, /Front Range/);
  assert.match(html, /Listen again/);
  assert.match(html, /Brown noise/);
  for (const mixHash of [undefined, '#mix=oops', encodeMixToHash(MODE_PRESETS.focus)]) {
    const historic = sanitizeSession({ ...seal, mixHash });
    assert.equal(historic.mixHash, undefined);
    assert.equal(historic.mixName, undefined);
    assert.equal(historic.waveSignature.length, 24);
    assert.doesNotMatch(detail(historic), /Listen again/);
  }
});

function syncFixture(sessions) {
  return {
    schemaVersion: 1, updatedAt: 1, deviceId: 'test', preferences: { updatedAt: 1 },
    pinnedAtmospheres: ['rain', 'vinyl', 'wind'], pinnedUpdatedAt: 1,
    modeConfigs: {}, modeConfigsUpdatedAt: 1, presets: [], deletedPresetIds: {},
    sessions, archiveByDevice: {}, standardBuildSec: 0, standardBuildUpdatedAt: 1,
  };
}

test('sync combines partial seals in either order without losing the imprint or the mix', () => {
  const seal = sanitizeSession(testSeal());
  const legacy = syncFixture([{ ...seal, id: 71, mixHash: undefined, mixName: undefined }]);
  const newer = syncFixture([{ ...seal, id: 52, waveSignature: undefined }]);
  for (const [first, second] of [[legacy, newer], [newer, legacy]]) {
    const merged = mergeSyncSnapshots(first, second);
    assert.deepEqual(merged.sessions, [seal]);
    assert.deepEqual(mergeSyncSnapshots(merged, legacy).sessions, [seal]);
  }
});

test('a full sync window fits the encrypted payload and retains older local seals', async t => {
  const seal = sanitizeSession(testSeal());
  const history = Array.from({ length: SYNC_MAX_SESSIONS + 5 }, (_, i) => ({
    ...seal, id: i + 1, stampSeed: i, cycleNumber: i + 1,
    startedAt: seal.startedAt + 1500000 * i, endedAt: seal.endedAt + 1500000 * i,
  }));
  const merged = mergeSyncSnapshots(syncFixture([]), syncFixture(history));
  assert.equal(merged.sessions.length, SYNC_MAX_SESSIONS);
  const { envelope } = await encryptSyncSnapshot(merged, 'test-only-mix-archive-fixture');
  assert.ok(Buffer.byteLength(JSON.stringify(envelope)) < 512 * 1024);

  const local = history.slice(0, -1);
  delete local.at(-1).mixHash;
  delete local.at(-1).mixName;
  t.mock.method(db.sessions, 'toArray', async () => local);
  const write = t.mock.method(db.sessions, 'bulkPut', async () => {});
  assert.equal(await mergeStoredSessions(merged.sessions), 1);
  const [writes] = write.mock.calls[0].arguments;
  assert.equal(writes.length, 2);
  assert.equal(writes[0].id, local.at(-1).id);
  assert.equal(writes[0].mixHash, seal.mixHash);
  assert.equal(writes[1].id, undefined);
});

test('the Ledger pages real seals and leaves specimens noninteractive', () => {
  const ledger = completedSessions => renderToStaticMarkup(createElement(LedgerSheet, {
    inlinePage: true, open: true, stats: {
      todayMinutes: 0, weekMinutes: 0, allTimeMinutes: 0,
      allTimeByModeMin: {}, allTimeBySkyMin: {}, completedSessions,
    },
  }));
  const specimen = ledger([]);
  assert.match(specimen, /Specimen Seals/);
  assert.doesNotMatch(specimen, /id="seal-|Listen again/);
  const populated = ledger(Array.from({ length: 70 }, (_, i) => ({ ...testSeal(), id: i + 1 })));
  assert.equal(populated.match(/id="seal-/g).length, 24);
  assert.match(populated, /24 of 70/);
  assert.match(populated, /Open Front Range seal/);
});

test('returning home after recall selects the iOS tab through the shell', () => {
  const previous = globalThis.window;
  const tabs = [];
  globalThis.window = {
    __SONE_PLATFORM__: 'ios',
    webkit: { messageHandlers: { sone: { postMessage: ({ type }) => {
      if (type === 'openHome') window.__soneBridge.setTab('home');
    } } } },
  };
  try {
    const cleanup = registerMacBridgeActions({ setTab: tab => tabs.push(tab) });
    window.__soneBridge.setTab('seals');
    postNativeOpenHome();
    assert.deepEqual(tabs, ['seals', 'home']);
    cleanup();
  } finally {
    if (previous === undefined) delete globalThis.window;
    else globalThis.window = previous;
  }
});

test('mode slides split gutters, tolerate thumb jitter, and cancel beyond the selector', () => {
  const bounds = { left: 0, right: 300, top: 50, bottom: 94 };
  const hit = (x, y = 72, prev = -1) => slideIndex(bounds, [30, 90, 150, 210, 270], x, y, prev);
  assert.deepEqual([0, 91, 150, 185, 300].map(x => hit(x)), [0, 1, 2, 3, 4]);
  assert.equal(hit(61, 72, 0), 0);
  assert.equal(hit(66, 72, 0), 1);
  assert.equal(hit(59, 72, 1), 1);
  assert.equal(hit(20, 102), 0);
  assert.deepEqual([hit(301), hit(-1), hit(18, 35), hit(100, 110)], [-1, -1, -1, -1]);
});

test('all surfaces share two ink strokes, independent of master volume and the current sky', () => {
  for (const mix of Object.values(MODE_PRESETS)) {
    const print = mixSamples(mix);
    assert.equal(print.length, STROKE_POINTS * 2);
    assert.equal(encodePrint(print).length, 430);
    const lab = new URL(shareMixUrl(mix));
    const sky = new URL(shareMixUrl({ ...mix, masterVolume: 0 }, 430));
    assert.equal(lab.origin, 'https://sone.audio');
    assert.equal(lab.searchParams.has('mix'), false);
    assert.equal(sky.hash, '');
    assert.equal(sky.searchParams.get('m'), '430');
    assert.equal(sky.searchParams.get('print'), lab.searchParams.get('print'));
    assert.deepEqual(decodePrint(lab.searchParams.get('print')), print);
    assert.deepEqual(mixSamples(decodeMixFromHash(lab.hash)), print);
  }
  const pure = cloneMixConfig(MODE_PRESETS.pure);
  const before = mixSamples(pure);
  pure.noise.rain = 0.300428;
  assert.notDeepEqual(mixSamples(pure), before);
  assert.deepEqual(mixSamples(pure), mixSamples(decodeMixFromHash(new URL(shareMixUrl(pure)).hash)));
  assert.equal(decodePrint('a'.repeat(429)), null);
  assert.equal(decodePrint('$'.repeat(430)), null);
});

test('shared links serve a raster card with the actual imprint, old links keep static art', async () => {
  const prev = globalThis.HTMLRewriter;
  const attributes = {};
  globalThis.HTMLRewriter = class {
    on(selector, handler) {
      handler.element({ setAttribute(_, value) { attributes[selector] = value; } });
      return this;
    }
    transform(response) { return response; }
  };
  const get = url => renderSharedPage({
    request: new Request(url.split('#')[0]),
    next: () => new Response('', { headers: { 'Content-Type': 'text/html' } }),
  });
  try {
    const mix = cloneMixConfig(MODE_PRESETS.pure);
    const image = 'meta[property="og:image"]';
    await get('https://sone.audio/?mode=pure&m=700');
    assert.match(attributes[image], /og\/day-pure.jpg$/);
    await get(shareMixUrl(mix));
    const first = attributes[image];
    assert.equal(attributes['meta[property="og:image:type"]'], 'image/png');
    assert.equal(attributes['meta[name="twitter:image"]'], first);
    const response = await get(first);
    assert.equal(response.headers.get('content-type'), 'image/png');
    const png = Buffer.from(await response.arrayBuffer());
    assert.equal(png.subarray(1, 4).toString(), 'PNG');
    assert.equal(png.readUInt32BE(16), 1200);
    assert.equal(png.readUInt32BE(20), 630);
    const offset = png.indexOf('IDAT');
    const raw = inflateSync(png.subarray(offset + 4, offset + 4 + png.readUInt32BE(offset - 4)));
    assert.equal(raw.length, 1201 * 630);
    const samples = mixSamples(mix);
    for (let i = 0; i < STROKE_POINTS; i++) {
      assert.ok(raw[(315 + samples[i] - 128) * 1201 + 121 + 6 * i] > 230);
    }
    mix.noise.wind = 0.7;
    await get(shareMixUrl(mix));
    assert.notEqual(attributes[image], first);
    assert.equal((await get('https://sone.audio/mix-print.png?print=bad')).status, 404);
  } finally {
    if (prev === undefined) delete globalThis.HTMLRewriter;
    else globalThis.HTMLRewriter = prev;
  }
});

test('mounting ConcentricPlaySeal in an active timed session does not replay the bezel write-on animation', () => {
  for (const timerMode of ['countdown', 'pomodoro']) {
    for (const progress of [0, 0.35]) {
      const html = renderToStaticMarkup(
        createElement(ConcentricPlaySeal, {
          isPlaying: true,
          mode: 'focus',
          timerMode,
          timerPhase: 'work',
          timerRunning: true,
          timerHeld: false,
          progress,
          onTogglePlay: () => {},
        }),
      );
      assert.ok(html.includes('data-chrono-bezel'), `${timerMode} should render bezel`);
      assert.ok(!html.includes('sone-bezel-write'), `${timerMode} should not replay sone-bezel-write on mount`);
      assert.ok(!html.includes('sone-bezel-nib-trail'), `${timerMode} should not replay sone-bezel-nib-trail on mount`);
      assert.ok(!html.includes('sone-bezel-tick-bloom'), `${timerMode} should not replay sone-bezel-tick-bloom on mount`);
      assert.ok(!html.includes('sone-bezel-origin-dot'), `${timerMode} should not replay sone-bezel-origin-dot on mount`);
    }
  }
});
