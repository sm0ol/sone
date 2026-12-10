#!/usr/bin/env node
/**
 * Sone Video & Stream Studio
 *
 * Renders a 1080p YouTube video (or a seamless livestream loop), a 1280x720
 * thumbnail, and ready-to-paste metadata straight from Sone's real audio
 * engine and Acoustic Print visuals.
 *
 * Usage:
 *   node scripts/video-studio/render-video.mjs --preset steady --minutes 0.25 --sky golden
 *   node scripts/video-studio/render-video.mjs --preset brown-noise --hours 8
 *   node scripts/video-studio/render-video.mjs --preset pulse --hours 4 --pomodoro 50/10
 *   node scripts/video-studio/render-video.mjs --preset rain --minutes 60 --loop
 *
 * Pipeline (the same for every length):
 *   1. Audio: sone_video_audio.cpp runs Sone's shared C++20 DSP core
 *      (shared/SoneAudio/Sources/SoneDSP) natively and streams ONE continuous
 *      48 kHz stereo render to raw s16le PCM in 4096-frame blocks. Memory stays
 *      constant for any length and there are no chunk seams. Engine configs
 *      come from the app's own packEngineConfig(), with the headphones route.
 *   2. Static assets: one headless Chrome pass paints the thumbnail, one paper
 *      plate per sky, the sky label sprites, and a glyph atlas for the
 *      bottom-left row (real EB Garamond and Courier Prime).
 *   3. Video: sone_video_frames.cpp composites every frame natively in
 *      BT.709 YUV420p: plate cross-fades, the live playing wave from
 *      BinauralVisualizer.tsx driven by each frame's 512-sample PCM window,
 *      the sky label, and the clock or Pomodoro row. Its stdout feeds ffmpeg
 *      directly (h264_videotoolbox, or libx264 as the fallback).
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildPresetMix,
  cloneMix,
  engineParams,
  ensureRenderer,
  ensureSamplePack,
  renderNativeAudio,
} from './nativeAudio.mjs';
import { ENCODERS, chooseEncoder, encoderArgs, ensureFrameRenderer, renderVideoFrames, writeFrameJob } from './nativeFrames.mjs';
import {
  PRESET_IDS,
  SKY_IDS,
  buildMetadata,
  buildPresets,
  formatDurationWords,
  loadSoneTables,
} from './presets.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const CHROME_BIN = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const FFMPEG = fs.existsSync('/opt/homebrew/bin/ffmpeg') ? '/opt/homebrew/bin/ffmpeg' : 'ffmpeg';

const SAMPLE_RATE = 48000;
const W = 1920;
const H = 1080;
const LOOP_XFADE_SEC = 8;
// The engine eases playback in over about 2.4 s. A loop discards this much
// render first, so the ease-in never lands inside the looped head.
const LOOP_WARMUP_SEC = 6;
// Pomodoro and sky events closer than this to the end of the programme are skipped.
const EVENT_END_GUARD_SEC = 3;
const CHIME = { 'focus-end': 0, 'break-end': 1 }; // SoneChimeKind
const LABEL_BOX = { x: 1600, y: 30, w: 280, h: 50 }; // must match visual.js
const LABEL_FADE_SEC = 1.5;
// Metadata chapters (one per sky) only for videos at least this long.
const CHAPTER_MIN_SEC = 180;

// -----------------------------------------------------------------------------
// CLI
// -----------------------------------------------------------------------------
function usage(msg) {
  if (msg) console.error(`\nError: ${msg}\n`);
  console.error(`Usage: node scripts/video-studio/render-video.mjs --preset <id> [options]

  --preset   ${PRESET_IDS.join('|')}  (default steady)
  --minutes  <N>  or  --hours <N>          (default --minutes 1)
  --sky      ${SKY_IDS.join('|')}
  --pomodoro <work>/<break>                e.g. 50/10 or 25/5
  --loop                                   seamless tail-to-head loop for 24/7 streams
  --fps      <N>                           (default 24)
  --out      <dir>                         (default scripts/video-studio/out/<preset>-<dur>)
  --seed     <N>                           engine seed (default: fixed per preset)
  --encoder  ${ENCODERS.join('|')}            H.264 encoder (default auto: VideoToolbox, else libx264)
  --audio-only                             render audio.flac + envelope.json only (no video)
  --keep-work                              keep intermediate files
`);
  process.exit(msg ? 1 : 0);
}

function parseArgs(argv) {
  const o = { preset: 'steady', minutes: null, hours: null, sky: null, pomodoro: null, loop: false, fps: 24, out: null, seed: null, encoder: 'auto', audioOnly: false, keepWork: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => {
      if (i + 1 >= argv.length) usage(`${a} needs a value`);
      return argv[++i];
    };
    if (a === '--preset') o.preset = next();
    else if (a === '--minutes') o.minutes = Number(next());
    else if (a === '--hours') o.hours = Number(next());
    else if (a === '--sky') o.sky = next();
    else if (a === '--pomodoro') o.pomodoro = next();
    else if (a === '--loop') o.loop = true;
    else if (a === '--fps') o.fps = Number(next());
    else if (a === '--out') o.out = next();
    else if (a === '--seed') o.seed = Number(next());
    else if (a === '--encoder') o.encoder = next();
    else if (a === '--keep-work') o.keepWork = true;
    else if (a === '--audio-only') o.audioOnly = true;
    else if (a === '--help' || a === '-h') usage();
    else usage(`unknown flag ${a}`);
  }
  if (!PRESET_IDS.includes(o.preset)) usage(`--preset must be one of ${PRESET_IDS.join(', ')}`);
  if (o.sky && !SKY_IDS.includes(o.sky)) usage(`--sky must be one of ${SKY_IDS.join(', ')}`);
  if (!Number.isFinite(o.fps) || o.fps < 1 || o.fps > 60) usage('--fps must be 1..60');
  if (!ENCODERS.includes(o.encoder)) usage(`--encoder must be one of ${ENCODERS.join(', ')}`);
  if (o.seed !== null && !(Number.isInteger(o.seed) && o.seed >= 0 && o.seed <= 0xffffffff)) usage('--seed must be an integer 0..4294967295');
  let sec = 60;
  if (o.hours !== null) sec = o.hours * 3600;
  else if (o.minutes !== null) sec = o.minutes * 60;
  if (!Number.isFinite(sec) || sec < 5) usage('duration must be at least 5 seconds');
  o.durationSec = Math.round(sec * 1000) / 1000;
  if (o.pomodoro) {
    const m = /^(\d+(?:\.\d+)?)\/(\d+(?:\.\d+)?)$/.exec(o.pomodoro);
    if (!m) usage('--pomodoro must look like 50/10');
    const workMin = Number(m[1]);
    const breakMin = Number(m[2]);
    o.pomodoro = { workMin, breakMin, workSec: workMin * 60, breakSec: breakMin * 60 };
  }
  return o;
}

function durTag(sec) {
  if (sec >= 3600 && sec % 3600 === 0) return `${sec / 3600}h`;
  if (sec >= 60 && sec % 60 === 0) return `${sec / 60}m`;
  return `${Math.round(sec)}s`;
}

// Progress output must never stall or crash a multi-hour render if the reader goes away.
process.stdout.on('error', () => {});
process.stderr.on('error', () => {});
const log = (...args) => console.log(...args);
const fmtSec = (ms) => `${(ms / 1000).toFixed(1)}s`;

// -----------------------------------------------------------------------------
// Local HTTP bridge between Node and the Chrome pages
// -----------------------------------------------------------------------------
class Bridge {
  constructor() {
    this.jobs = new Map();
    this.server = http.createServer((req, res) => this.handle(req, res));
  }

  async listen() {
    await new Promise((r) => this.server.listen(0, '127.0.0.1', r));
    this.port = this.server.address().port;
    this.origin = `http://127.0.0.1:${this.port}`;
  }

  close() {
    this.server.close();
    this.server.closeAllConnections?.();
  }

  register(job) {
    this.jobs.set(job.id, job);
  }

  async handle(req, res) {
    try {
      const url = new URL(req.url, 'http://x');
      const parts = url.pathname.split('/').filter(Boolean);
      if (req.method === 'GET') return this.handleGet(url, parts, res);
      const body = await readBody(req);
      const job = this.jobs.get(parts[1]);
      if (!job) {
        res.writeHead(404).end();
        return;
      }
      job.touch?.();
      const route = parts[0];
      if (route === 'png') await job.onPng(body, url.searchParams.get('k'));
      else if (route === 'job-done') job.onDone();
      else if (route === 'job-error') job.onError(new Error(body.toString('utf8')));
      else {
        res.writeHead(404).end();
        return;
      }
      res.writeHead(200, { 'Content-Type': 'text/plain' }).end('ok');
    } catch (err) {
      res.writeHead(500).end(String(err?.message ?? err));
      const job = this.jobs.get(new URL(req.url, 'http://x').pathname.split('/')[2]);
      job?.onError(err);
    }
  }

  handleGet(url, parts, res) {
    if (parts[0] === 'page' && this.jobs.has(parts[1])) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(this.jobs.get(parts[1]).html);
      return;
    }
    if (url.pathname === '/visual.js') {
      res.writeHead(200, { 'Content-Type': 'text/javascript' }).end(fs.readFileSync(path.join(__dirname, 'visual.js')));
      return;
    }
    res.writeHead(404).end();
  }
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

let jobCounter = 0;
const nextJobId = (kind) => `${kind}-${++jobCounter}-${Math.random().toString(36).slice(2, 8)}`;

/**
 * Opens a page in its own headless Chrome process and resolves once the page
 * reports done. `handlers.onPng(body, name)` receives each posted asset.
 */
function runChromeJob(bridge, workDir, { id, html, handlers = {}, idleTimeoutMs = 90000 }) {
  return new Promise((resolve, reject) => {
    const profileDir = path.join(workDir, 'chrome', id);
    fs.mkdirSync(profileDir, { recursive: true });
    let settled = false;
    let idleTimer = null;
    let chrome = null;

    const finish = (err, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(idleTimer);
      bridge.jobs.delete(id);
      // Settle first: cleanup below must never be able to strand this promise.
      if (err) reject(err);
      else resolve(value);
      try {
        chrome?.kill('SIGKILL');
      } catch {
        // already gone
      }
      // Chrome helper processes keep writing to the profile for a moment after
      // the kill, so remove it asynchronously, with retries, and ignore failures.
      setTimeout(() => fs.rm(profileDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }, () => {}), 500);
    };
    const touch = () => {
      clearTimeout(idleTimer);
      idleTimer = setTimeout(() => finish(new Error(`Chrome job ${id} made no progress for ${idleTimeoutMs / 1000}s`)), idleTimeoutMs);
    };

    bridge.register({
      id,
      html,
      touch,
      onPng: handlers.onPng ?? (async () => {}),
      onDone: () => finish(null, true),
      onError: (err) => finish(err),
    });

    touch();
    chrome = spawn(
      CHROME_BIN,
      [
        '--headless=new',
        '--no-first-run',
        '--no-default-browser-check',
        '--mute-audio',
        '--disable-background-timer-throttling',
        '--disable-renderer-backgrounding',
        '--disable-backgrounding-occluded-windows',
        '--hide-scrollbars',
        '--window-size=1920,1080',
        `--user-data-dir=${profileDir}`,
        `${bridge.origin}/page/${id}`,
      ],
      { stdio: ['ignore', 'ignore', 'ignore'] },
    );
    chrome.on('error', (err) => finish(err));
    chrome.on('exit', (code) => {
      if (!settled) finish(new Error(`Chrome exited (${code}) before job ${id} finished`));
    });
  });
}

// -----------------------------------------------------------------------------
// Audio: one continuous native render of the shared C++20 DSP core
// -----------------------------------------------------------------------------
const S = (sec) => Math.round(sec * SAMPLE_RATE);

/** Fixed default seed per preset (FNV-1a of the id), so re-renders sound the same. */
function presetSeed(id) {
  let h = 0x811c9dc5;
  for (const ch of id) {
    h ^= ch.charCodeAt(0);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/**
 * Engine timeline in programme (output) seconds, the same way the app drives
 * the engine:
 * - circadian phase follows the sky on screen (it only steers key choice);
 * - pomodoro: `focus-end` chime when a break starts and `break-end` when work
 *   resumes (App.tsx handlePomodoroPhaseChange). With the app's default
 *   "auto relax on break", music presets swap to MODE_PRESETS.relax for the
 *   break, keeping the master volume. Brown noise, rain, and Drift keep their
 *   own mix and only chime, so a noise video stays a noise video.
 *
 * `beats` is the wave's beat Hz over time from the same events, so the wave
 * and the sound switch together. Like BinauralVisualizer.tsx it uses the mix's
 * beat Hz when binaural is on, else 8 Hz.
 */
function buildAudioTimeline(tables, opts, skySchedule) {
  const workMix = buildPresetMix(tables, opts.preset);
  let breakMix = null;
  if (opts.pomodoro && workMix.mode !== 'pure' && workMix.mode !== 'relax') {
    breakMix = cloneMix(tables.MODE_PRESETS.relax);
    breakMix.masterVolume = workMix.masterVolume;
  }
  const pack = (state) => Float32Array.from(tables.packEngineConfig(engineParams(state.phase === 'break' && breakMix ? breakMix : workMix, state.sky)));

  const changes = [];
  for (const s of skySchedule.slice(1)) changes.push({ at: s.at, sky: s.key });
  if (opts.pomodoro) {
    const { workSec, breakSec, blocks } = opts.pomodoro;
    for (let b = 0; b < blocks; b++) {
      changes.push({ at: b * (workSec + breakSec) + workSec, phase: 'break', chime: CHIME['focus-end'] });
      changes.push({ at: (b + 1) * (workSec + breakSec), phase: 'work', chime: CHIME['break-end'] });
    }
  }
  const lastAt = opts.durationSec - EVENT_END_GUARD_SEC;
  changes.sort((a, b) => a.at - b.at);

  const beatOf = (state) => {
    const mix = state.phase === 'break' && breakMix ? breakMix : workMix;
    return mix.binaural.enabled ? mix.binaural.beatHz : 8;
  };

  const state = { sky: skySchedule[0].key, phase: 'work' };
  const initialConfig = pack(state);
  const events = [];
  const beats = [{ at: 0, hz: beatOf(state) }];
  let current = initialConfig;
  for (const c of changes) {
    if (c.at <= 0 || c.at > lastAt) continue;
    if (c.sky) state.sky = c.sky;
    if (c.phase) state.phase = c.phase;
    const next = pack(state);
    const ev = { at: c.at };
    if (next.some((v, i) => v !== current[i])) ev.config = next;
    if (c.chime !== undefined) ev.chime = c.chime;
    current = next;
    if (ev.config || ev.chime !== undefined) events.push(ev);
    const hz = beatOf(state);
    if (hz !== beats[beats.length - 1].hz) beats.push({ at: c.at, hz });
  }
  return { workMix, breakMix, initialConfig, events, beats };
}

/**
 * Renders the whole programme in one pass and streams it to
 * `workDir/audio.s16le`. Loop renders discard a warm-up, hold the first
 * 8 s, and cross-fade the extra 8 s tail into it, so output sample p is
 * render sample warm + 8 s + p (events are scheduled with that offset).
 */
async function renderAudio(workDir, opts, tables, skySchedule) {
  const binPath = ensureRenderer(log);
  const pack = await ensureSamplePack(log);
  const warmFrames = opts.loop ? S(LOOP_WARMUP_SEC) : 0;
  const xfadeFrames = opts.loop ? S(LOOP_XFADE_SEC) : 0;
  const programFrames = S(opts.durationSec);
  const timeline = buildAudioTimeline(tables, opts, skySchedule);
  const isMusic = timeline.workMix.mode !== 'pure';
  const seedLo = opts.seed ?? presetSeed(opts.preset);

  const renderSec = (warmFrames + programFrames + xfadeFrames) / SAMPLE_RATE;
  log(
    `  Audio: native C++20 DSP core, one continuous ${renderSec.toFixed(1)}s render at ${SAMPLE_RATE} Hz stereo` +
      `, headphones route, seed ${seedLo}, ${pack.count} samples${pack.cached ? ' (cached pack)' : ''}` +
      (timeline.events.length ? `, ${timeline.events.length} timed event(s)` : ''),
  );

  const t0 = Date.now();
  let lastPrint = 0;
  const { stats, env } = await renderNativeAudio({
    binPath,
    workDir,
    sampleRate: SAMPLE_RATE,
    fps: opts.fps,
    seedLo,
    seedHi: 0x534f4e45,
    warmFrames,
    programFrames,
    xfadeFrames,
    packPath: pack.path,
    requireSamples: isMusic,
    pcmPath: path.join(workDir, 'audio.s16le'),
    initialConfig: timeline.initialConfig,
    events: timeline.events.map((e) => ({ ...e, frame: warmFrames + xfadeFrames + S(e.at) })),
    onProgress: (pos, total, el) => {
      const now = Date.now();
      if (pos !== total && now - lastPrint < 1000) return;
      lastPrint = now;
      const x = pos / SAMPLE_RATE / Math.max(1e-3, el);
      process.stdout.write(`\r  Audio ${((100 * pos) / total).toFixed(1)}% (${(pos / SAMPLE_RATE).toFixed(0)}s of ${(total / SAMPLE_RATE).toFixed(0)}s, ${x.toFixed(0)}x real time)   `);
    },
  });
  process.stdout.write('\n');

  // Hard checks: a bad render must never reach the encoder.
  const fail = (msg) => {
    throw new Error(`Native audio check failed: ${msg}\n${JSON.stringify(stats)}`);
  };
  if (stats.programFrames !== programFrames) fail(`wrote ${stats.programFrames} of ${programFrames} frames`);
  if (stats.faultCount !== 0) fail(`engine reported ${stats.faultCount} non-finite sample fault(s)`);
  if (stats.samplesLoaded !== pack.count) fail(`registered ${stats.samplesLoaded} of ${pack.count} samples`);
  if (isMusic && !stats.sampleKitLoaded) fail('music sample kit did not load');
  // The soft knee caps PCM at -0.5 dBFS; anything above means the knee failed.
  if (stats.peakDb > -0.45 || stats.fullScaleFrames > 0) fail(`PCM peak ${stats.peakDb} dBFS is above the -0.5 dBFS ceiling`);
  // On headphones the engine delivers a true stereo binaural beat, except
  // Velvet Auto above 26 Hz (Lucid 40 Hz), which it delivers as quadrature AM
  // by design (sone_binaural.hpp). The video must match that exactly.
  const bin = timeline.workMix.binaural;
  if (bin.enabled && isMusic) {
    const gammaAm = (bin.deliveryMode ?? 'auto') === 'auto' && (bin.toneStyle ?? 'velvet') === 'velvet' && bin.beatHz > 26;
    const expected = gammaAm ? 2 : 1;
    if (stats.deliveryMode !== expected) fail(`expected delivery mode ${expected}, got ${stats.deliveryMode}`);
    if (expected === 1 && Math.abs(stats.leftEarHz - stats.rightEarHz) < 0.5) {
      fail(`binaural ears are not split (L ${stats.leftEarHz} Hz, R ${stats.rightEarHz} Hz)`);
    }
  }
  let peakEnv = 0;
  for (const v of env) peakEnv = Math.max(peakEnv, v);
  if (peakEnv < 1e-4) fail(`rendered silence (peak frame RMS ${peakEnv})`);

  return {
    env,
    stats,
    elapsedMs: Date.now() - t0,
    programFrames,
    beats: timeline.beats,
    breakMix: timeline.breakMix ? 'relax' : null,
    binaural: bin.enabled && isMusic,
  };
}

// -----------------------------------------------------------------------------
// ffmpeg helpers
// -----------------------------------------------------------------------------
const AAC = ['-c:a', 'aac', '-b:a', '256k', '-ar', String(SAMPLE_RATE), '-ac', '2'];

function runFfmpeg(args, label) {
  return new Promise((resolve, reject) => {
    const proc = spawn(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-y', ...args], { stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    proc.stderr.on('data', (d) => (stderr += d));
    proc.on('error', reject);
    proc.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg (${label}) exited ${code}\n${stderr}`))));
  });
}

const flacArgs = (pcmPath, out) => ['-f', 's16le', '-ar', String(SAMPLE_RATE), '-ac', '2', '-i', pcmPath, '-c:a', 'flac', out];

function visualHtml(job) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8" />
<link rel="preconnect" href="https://fonts.googleapis.com" />
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
<link href="https://fonts.googleapis.com/css2?family=Courier+Prime:wght@400&family=EB+Garamond:ital,wght@0,400;0,500;1,400&display=swap" rel="stylesheet" />
<style>html,body{margin:0;background:#f1ede4}canvas{display:block}</style></head>
<body><canvas id="c"></canvas>
<script>window.__SONE_VISUAL_JOB__ = ${JSON.stringify(job)};</script>
<script src="/visual.js"></script></body></html>`;
}

/** Runs a Chrome job whose page posts named assets; `dest(name)` picks each file path. */
async function runAssetJob(bridge, workDir, job, dest) {
  const written = {};
  await runChromeJob(bridge, workDir, {
    id: job.jobId,
    html: visualHtml(job),
    handlers: {
      onPng: async (buf, name) => {
        if (!name || name.includes('/') || name.includes('..')) throw new Error(`bad asset name ${name}`);
        const file = dest(name);
        await fs.promises.writeFile(file, buf);
        written[name] = file;
      },
    },
  });
  return written;
}

// -----------------------------------------------------------------------------
// Main
// -----------------------------------------------------------------------------
async function main() {
  const tStart = Date.now();
  const opts = parseArgs(process.argv.slice(2));
  const tables = await loadSoneTables(ROOT);
  const PRESETS = buildPresets(tables);
  const preset = PRESETS[opts.preset];

  const skyArg = opts.sky ?? preset.defaultSky;
  const pinnedSky = skyArg === 'circadian' ? null : skyArg;

  if (opts.loop && opts.durationSec <= LOOP_XFADE_SEC * 1.5) usage('--loop needs more than 12 seconds');
  if (opts.pomodoro) {
    const period = opts.pomodoro.workSec + opts.pomodoro.breakSec;
    opts.pomodoro.blocks = Math.max(1, Math.ceil(opts.durationSec / period - 1e-9));
    if (opts.loop && Math.abs(opts.durationSec / period - Math.round(opts.durationSec / period)) > 1e-6) {
      usage(`--loop with --pomodoro needs a length that is a whole number of ${period / 60} minute periods`);
    }
  }

  const outDir = path.resolve(
    opts.out ??
      path.join(__dirname, 'out', `${opts.preset}-${durTag(opts.durationSec)}${opts.pomodoro ? `-pomodoro${opts.pomodoro.workMin}-${opts.pomodoro.breakMin}` : ''}${opts.loop ? '-loop' : ''}`),
  );
  const workDir = path.join(outDir, '.work');
  fs.mkdirSync(workDir, { recursive: true });

  log(`\n[Sone Video Studio] ${preset.modeName} (${opts.preset}), ${formatDurationWords(opts.durationSec)}, sky=${skyArg}` +
    `${opts.pomodoro ? `, pomodoro ${opts.pomodoro.workMin}/${opts.pomodoro.breakMin}` : ''}${opts.loop ? ', loop' : ''}, ${opts.fps} fps`);
  log(`  Output: ${outDir}`);

  // One sky schedule feeds the engine's circadian phase, the on-screen sky
  // cross-fades (centred on these times), and the metadata chapters.
  const circadianKeys = ['dawn', 'day', 'golden', 'moonlit'];
  const skyKeys = pinnedSky ? [pinnedSky] : circadianKeys;
  const skySchedule = skyKeys.map((key, k) => ({ at: (k * opts.durationSec) / skyKeys.length, key }));
  const chapterPlan = !pinnedSky && opts.durationSec >= CHAPTER_MIN_SEC ? skySchedule.map((s) => ({ key: s.key, chapterStart: s.at })) : null;

  const bridge = new Bridge();
  await bridge.listen();
  const timings = {};

  try {
    // 1. Audio
    let t0 = Date.now();
    const audio = await renderAudio(workDir, opts, tables, skySchedule);
    timings.audio = Date.now() - t0;
    fs.writeFileSync(
      path.join(outDir, 'envelope.json'),
      JSON.stringify({
        fps: opts.fps,
        frames: audio.env.length,
        note: 'rms: raw mono RMS per video frame of the final audio (the wave itself reads the 512-sample PCM window that ends each frame)',
        rms: Array.from(audio.env, (v) => Number(v.toFixed(5))),
      }),
    );
    fs.writeFileSync(path.join(outDir, 'audio-stats.json'), JSON.stringify({ engine: 'SoneDSP C++20 native', ...audio.stats }, null, 2));
    const st = audio.stats;
    const audioX = opts.durationSec / Math.max(1e-3, timings.audio / 1000);
    log(
      `  Audio done in ${fmtSec(timings.audio)} (${audioX.toFixed(0)}x real time end to end; DSP ${st.renderSec.toFixed(2)}s, ${st.realtimeX.toFixed(0)}x)` +
        `, peak ${st.peakDb.toFixed(2)} dBFS, RMS ${st.rmsDb.toFixed(1)} dBFS, ${st.faultCount} faults` +
        (!audio.binaural
          ? ''
          : st.deliveryMode === 1
            ? `, stereo binaural L ${st.leftEarHz.toFixed(1)} Hz / R ${st.rightEarHz.toFixed(1)} Hz`
            : `, ${preset.hzLabel} quadrature AM delivery on a ${st.leftEarHz.toFixed(1)} Hz carrier`),
    );

    const audioPath = path.join(workDir, 'audio.s16le');
    if (opts.audioOnly) {
      const flacPath = path.join(outDir, 'audio.flac');
      await runFfmpeg(flacArgs(audioPath, flacPath), 'flac');
      if (!opts.keepWork) await fs.promises.rm(workDir, { recursive: true, force: true });
      log(`\n  Done in ${fmtSec(Date.now() - tStart)} (audio only)\n  audio.flac     ${flacPath}\n  envelope.json  ${path.join(outDir, 'envelope.json')}`);
      return;
    }

    // 2. Static assets: thumbnail, plates, label sprites, bottom-left row atlas
    t0 = Date.now();
    const thumbTags = [preset.tag];
    if (opts.loop) thumbTags.push('24/7');
    else if (opts.pomodoro) thumbTags.push(`${opts.pomodoro.workMin}/${opts.pomodoro.breakMin}`);
    else if (opts.durationSec >= 3600) thumbTags.push(formatDurationWords(opts.durationSec));
    thumbTags.push('Zero ads');
    const visualJob = {
      fps: opts.fps,
      durationSec: opts.durationSec,
      loop: opts.loop,
      modeName: preset.modeName,
      hzLabel: preset.hzLabel,
      pomodoro: opts.pomodoro,
      seed: 9100 + PRESET_IDS.indexOf(opts.preset) * 131,
    };
    const assetsId = nextJobId('assets');
    const assets = await runAssetJob(
      bridge,
      workDir,
      {
        ...visualJob,
        kind: 'assets',
        jobId: assetsId,
        skyKeys,
        thumbSky: pinnedSky ?? 'golden',
        thumbTitle: preset.thumbTitle,
        thumbWaveMode: preset.thumbWaveMode,
        sealMode: preset.thumbWaveMode,
        thumbTags,
      },
      (name) => path.join(name === 'thumbnail.png' ? outDir : workDir, name),
    );
    // Optional parity check: SONE_VIDEO_HUD_REFERENCE=<sec> also saves the
    // bottom-left row as drawBottomRow() paints it (first sky, 960x80 RGBA at y 980).
    if (process.env.SONE_VIDEO_HUD_REFERENCE) {
      const refId = nextJobId('hud-ref');
      await runAssetJob(
        bridge,
        workDir,
        { ...visualJob, kind: 'hud-reference', jobId: refId, skyKeys, referenceT: Number(process.env.SONE_VIDEO_HUD_REFERENCE) },
        (name) => path.join(outDir, name),
      );
    }
    timings.assets = Date.now() - t0;
    const thumbPath = assets['thumbnail.png'];
    const thumbBytes = fs.statSync(thumbPath).size;
    const hudManifest = JSON.parse(fs.readFileSync(assets['hud-manifest.json'], 'utf8'));
    const skyColors = JSON.parse(fs.readFileSync(assets['skies.json'], 'utf8'));
    log(
      `  Static assets done in ${fmtSec(timings.assets)}: thumbnail (${(thumbBytes / 1e6).toFixed(2)} MB${thumbBytes > 2e6 ? ', over the 2 MB YouTube limit' : ''}), ` +
        `${skyKeys.length} plate(s), ${skyKeys.length} label(s), ${hudManifest.glyphs.length / hudManifest.phases} row glyphs`,
    );
    if (hudManifest.maxLayoutError > 0.01) log(`  Note: bottom-left row glyph advances differ from Chrome's layout by ${hudManifest.maxLayoutError.toFixed(3)} px`);

    // 3. Video: native compositor -> ffmpeg
    t0 = Date.now();
    const frameBin = ensureFrameRenderer(log);
    const encoder = chooseEncoder(opts.encoder, { width: W, height: H, fps: opts.fps });
    log(`  Encoder: ${encoder.kind === 'videotoolbox' ? 'h264_videotoolbox (hardware)' : 'libx264 veryfast'} (${encoder.reason})`);

    const frameCount = Math.round(opts.durationSec * opts.fps);
    const jobPath = path.join(workDir, 'frames-job.txt');
    writeFrameJob(jobPath, {
      width: W,
      height: H,
      fps: opts.fps,
      frameCount,
      sampleRate: SAMPLE_RATE,
      programFrames: audio.programFrames,
      pcmPath: audioPath,
      loop: opts.loop,
      pure: preset.waveMode === 'pure',
      noiseTone: preset.noiseTone ?? { warmth: 0.5, motion: 0.5 },
      beats: audio.beats,
      labelFadeSec: LABEL_FADE_SEC,
      skies: skyKeys.map((key) => ({
        platePath: assets[`plate-${key}.rgba`],
        labelPath: assets[`label-${key}.rgba`],
        labelBox: LABEL_BOX,
        accentRgb: skyColors[key].accentRgb,
        inkRgb: skyColors[key].inkRgb,
      })),
      skyOrder: skyKeys.map((_, i) => i),
      hud: { atlasPath: assets['hud-atlas.rgba'], manifest: hudManifest },
      hzLabel: preset.hzLabel,
      pomodoro: opts.pomodoro,
    });

    const videoPath = path.join(outDir, 'video.mp4');
    const colorIn = ['-color_range', 'tv', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709'];
    const ffmpegArgs = [
      '-f', 'rawvideo', '-pix_fmt', 'yuv420p', '-s', `${W}x${H}`, '-framerate', String(opts.fps), ...colorIn, '-i', 'pipe:0',
      '-f', 's16le', '-ar', String(SAMPLE_RATE), '-ac', '2', '-i', audioPath,
      '-map', '0:v', '-map', '1:a',
      ...encoderArgs(encoder.kind, opts.fps), ...AAC,
      '-t', String(opts.durationSec), '-movflags', '+faststart', videoPath,
    ];
    let lastPrint = 0;
    const videoStats = await renderVideoFrames({
      binPath: frameBin,
      jobPath,
      ffmpegArgs,
      onProgress: (done, total, el) => {
        const now = Date.now();
        if (done !== total && now - lastPrint < 1000) return;
        lastPrint = now;
        const fps = done / Math.max(1e-3, el);
        process.stdout.write(
          `\r  Video ${((100 * done) / total).toFixed(1)}% (${done}/${total} frames, ${fps.toFixed(0)} fps, ${(fps / opts.fps).toFixed(1)}x real time)   `,
        );
      },
    });
    process.stdout.write('\n');
    timings.video = Date.now() - t0;
    const videoX = opts.durationSec / Math.max(1e-3, timings.video / 1000);
    const videoBytes = fs.statSync(videoPath).size;
    log(
      `  Video done in ${fmtSec(timings.video)} (${videoX.toFixed(1)}x real time, ${videoStats.fps.toFixed(0)} fps, ${videoStats.threads} compositor threads, ` +
        `${((videoBytes * 8) / opts.durationSec / 1e6).toFixed(1)} Mbit/s)`,
    );

    // Loop streams: lossless gapless audio for the RTMP restreamer.
    // AAC adds encoder priming, so `-stream_loop -1 -c copy` on the MP4 drops
    // ~9 ms of audio at every wrap. FLAC loops sample-exact; the streamer
    // copies the video and re-encodes only this audio (negligible CPU).
    if (opts.loop) await runFfmpeg(flacArgs(audioPath, path.join(outDir, 'stream-audio.flac')), 'flac');

    // 4. Metadata
    const meta = buildMetadata(preset, { ...opts, phasePlan: chapterPlan, breakMix: audio.breakMix });
    fs.writeFileSync(path.join(outDir, 'metadata.txt'), meta.text);

    if (!opts.keepWork) {
      await new Promise((r) => setTimeout(r, 800));
      await fs.promises.rm(workDir, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 }).catch((err) => {
        log(`  Note: could not remove ${workDir} (${err.code ?? err.message}); delete it by hand.`);
      });
    }

    const total = Date.now() - tStart;
    log(
      `\n  Done in ${fmtSec(total)} (${(opts.durationSec / (total / 1000)).toFixed(1)}x real time overall: ` +
        `audio ${fmtSec(timings.audio)}, assets ${fmtSec(timings.assets)}, video ${fmtSec(timings.video)})`,
    );
    log(`  video.mp4      ${videoPath}`);
    log(`  thumbnail.png  ${thumbPath}`);
    log(`  metadata.txt   ${path.join(outDir, 'metadata.txt')}`);
    log(`  envelope.json  ${path.join(outDir, 'envelope.json')}`);
    if (opts.loop) {
      log(`  stream-audio.flac  ${path.join(outDir, 'stream-audio.flac')}`);
      log(
        '\n  Stream it 24/7 (video copied, gapless FLAC audio re-encoded to AAC):\n' +
          '    ffmpeg -re -stream_loop -1 -i video.mp4 -stream_loop -1 -i stream-audio.flac \\\n' +
          '      -map 0:v -map 1:a -c:v copy -c:a aac -b:a 256k -ar 48000 \\\n' +
          '      -f flv rtmp://a.rtmp.youtube.com/live2/<stream-key>',
      );
    }
  } finally {
    bridge.close();
  }
}

main().catch((err) => {
  console.error(`\n${err?.stack ?? err}`);
  process.exit(1);
});
