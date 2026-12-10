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
 * Pipeline:
 *   1. Audio: sone_video_audio.cpp runs Sone's shared C++20 DSP core
 *      (shared/SoneAudio/Sources/SoneDSP) natively and streams ONE continuous
 *      48 kHz stereo render to raw s16le PCM in 4096-frame blocks, with the
 *      per-video-frame RMS envelope computed on the fly. Memory stays constant
 *      for any length and there are no chunk seams. Engine configs come from
 *      the app's own packEngineConfig(), with the headphones output route.
 *   2. Thumbnail: one Canvas 2D render in Chrome, posted back as PNG.
 *   3. Video, short (<= 3 min): every frame drawn in Chrome, RMS-synced to the
 *      audio, streamed as raw RGBA over local HTTP into ffmpeg stdin.
 *      Video, long (> 3 min): one seamless 60 s wave cycle per sky phase,
 *      looped and cross-faded by an ffmpeg filtergraph, with the bottom-left
 *      clock row overlaid from a 1 fps RGBA strip that Chrome draws.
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
const SHORT_PATH_MAX_SEC = 180;
const CYCLE_SEC = 60;
const LOOP_XFADE_SEC = 8;
// The engine eases playback in over about 2.4 s. A loop discards this much
// render first, so the ease-in never lands inside the looped head.
const LOOP_WARMUP_SEC = 6;
// Pomodoro and sky events closer than this to the end of the programme are skipped.
const EVENT_END_GUARD_SEC = 3;
const CHIME = { 'focus-end': 0, 'break-end': 1 }; // SoneChimeKind
const STRIP = { x: 0, y: 980, w: 960, h: 80 };
const LABEL_BOX = { x: 1600, y: 30, w: 280, h: 50 }; // must match visual.js
const LABEL_FADE_SEC = 1.5;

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
  --audio-only                             render audio.flac + envelope.json only (no video)
  --keep-work                              keep intermediate files
`);
  process.exit(msg ? 1 : 0);
}

function parseArgs(argv) {
  const o = { preset: 'steady', minutes: null, hours: null, sky: null, pomodoro: null, loop: false, fps: 24, out: null, seed: null, audioOnly: false, keepWork: false };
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
    else if (a === '--keep-work') o.keepWork = true;
    else if (a === '--audio-only') o.audioOnly = true;
    else if (a === '--help' || a === '-h') usage();
    else usage(`unknown flag ${a}`);
  }
  if (!PRESET_IDS.includes(o.preset)) usage(`--preset must be one of ${PRESET_IDS.join(', ')}`);
  if (o.sky && !SKY_IDS.includes(o.sky)) usage(`--sky must be one of ${SKY_IDS.join(', ')}`);
  if (!Number.isFinite(o.fps) || o.fps < 1 || o.fps > 60) usage('--fps must be 1..60');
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
      if (route === 'frame') await job.onFrame(Number(url.searchParams.get('i')), body);
      else if (route === 'png') await job.onPng(body, url.searchParams.get('k'));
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
 * reports done. `handlers` receive frames or PNGs posted by the page.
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
      onFrame: handlers.onFrame ?? (async () => {}),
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

  const state = { sky: skySchedule[0].key, phase: 'work' };
  const initialConfig = pack(state);
  const events = [];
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
  }
  return { workMix, breakMix, initialConfig, events };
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

  return { env, stats, elapsedMs: Date.now() - t0, breakMix: timeline.breakMix ? 'relax' : null, binaural: bin.enabled && isMusic };
}

/**
 * Smooths the raw per-frame RMS into a calm 0..1 "energy" curve: dB domain,
 * one-pole attack/release, normalised around the median, then a second gentle
 * pass. Loop renders smooth circularly so the curve wraps without a jump.
 */
function smoothEnergy(rawEnv, fps, loop) {
  const n = rawEnv.length;
  const db = Array.from(rawEnv, (v) => 20 * Math.log10(v + 1e-7));
  const skip = Math.min(n - 1, Math.round(fps * 1.0));
  const sorted = db.slice(skip).sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)] ?? -40;
  const aAtk = 1 - Math.exp(-1 / (fps * 0.3));
  const aRel = 1 - Math.exp(-1 / (fps * 0.9));
  const aPost = 1 - Math.exp(-1 / (fps * 0.45));
  const passes = loop ? 2 : 1;
  let s = db[loop ? n - 1 : 0];
  let e = 0.5;
  const out = new Float32Array(n);
  for (let p = 0; p < passes; p++) {
    for (let i = 0; i < n; i++) {
      const target = db[i];
      s += (target - s) * (target > s ? aAtk : aRel);
      const norm = Math.min(1, Math.max(0, 0.5 + (s - median) / 9));
      e += (norm - e) * aPost;
      if (p === passes - 1) out[i] = e;
    }
  }
  return out;
}

// -----------------------------------------------------------------------------
// ffmpeg helpers
// -----------------------------------------------------------------------------
const COLOR_OUT = ['-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv'];
const TO_709 = 'scale=out_color_matrix=bt709:out_range=tv:flags=bicubic,format=yuv420p';

function x264Final(fps) {
  return [
    '-c:v', 'libx264', '-preset', 'fast', '-tune', 'stillimage', '-crf', '22', '-pix_fmt', 'yuv420p',
    '-g', String(fps * 2), '-keyint_min', String(fps * 2), '-sc_threshold', '0',
    ...COLOR_OUT,
  ];
}
const AAC = ['-c:a', 'aac', '-b:a', '256k', '-ar', String(SAMPLE_RATE), '-ac', '2'];

function startFfmpeg(args, label) {
  const proc = spawn(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-y', ...args], { stdio: ['pipe', 'ignore', 'pipe'] });
  let stderr = '';
  proc.stderr.on('data', (d) => {
    stderr += d.toString();
  });
  proc.stdin.on('error', () => {});
  const exited = new Promise((resolve, reject) => {
    proc.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg (${label}) exited ${code}\n${stderr}`))));
    proc.on('error', reject);
  });
  return { proc, exited };
}

/** Writes a buffer to ffmpeg stdin, waiting for drain (backpressure to Chrome). */
function writeFrame(proc, buf) {
  return new Promise((resolve, reject) => {
    if (proc.stdin.destroyed) return reject(new Error('ffmpeg stdin closed'));
    if (proc.stdin.write(buf)) resolve();
    else proc.stdin.once('drain', resolve);
  });
}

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

/** Runs a frames/cycle/strip page and streams every frame into ffmpeg stdin. */
async function streamFramesToFfmpeg(bridge, workDir, job, ffArgs, label, { frameBytes, onProgress } = {}) {
  const ff = startFfmpeg(ffArgs, label);
  let expected = 0;
  const jobPromise = runChromeJob(bridge, workDir, {
    id: job.jobId,
    html: visualHtml(job),
    handlers: {
      onFrame: async (i, buf) => {
        if (i !== expected) throw new Error(`${label}: frame ${i} arrived, expected ${expected}`);
        if (frameBytes && buf.length !== frameBytes) throw new Error(`${label}: frame ${i} has ${buf.length} bytes`);
        expected++;
        await writeFrame(ff.proc, buf);
        onProgress?.(expected);
      },
    },
  });
  let jobFinished = false;
  const earlyExit = ff.exited.then(() => {
    if (!jobFinished) throw new Error(`ffmpeg (${label}) ended before Chrome sent every frame`);
  });
  earlyExit.catch(() => {});
  try {
    await Promise.race([jobPromise.then(() => (jobFinished = true)), earlyExit]);
  } catch (err) {
    ff.proc.kill('SIGKILL');
    throw err;
  }
  ff.proc.stdin.end();
  await ff.exited;
  if (expected !== job.frameCount) throw new Error(`${label}: got ${expected} of ${job.frameCount} frames`);
}

function progressPrinter(label, total) {
  const t0 = Date.now();
  let last = 0;
  return (done) => {
    const now = Date.now();
    if (done !== total && now - last < 500) return;
    last = now;
    const rate = done / Math.max(0.001, (now - t0) / 1000);
    process.stdout.write(`\r  ${label}: ${done}/${total} (${rate.toFixed(1)}/s)   `);
    if (done === total) process.stdout.write('\n');
  };
}

// -----------------------------------------------------------------------------
// Phase plan for the long path
// -----------------------------------------------------------------------------
/**
 * Splits the programme into whole 60 s cycles per sky phase. Phase k plays
 * L_k cycles; consecutive phases overlap by one cycle (the xfade), so every
 * xfade offset is a multiple of the cycle and both sides show the same wave.
 */
function planPhases(skyKeys, durationSec) {
  const n = skyKeys.length;
  const cycles = Math.ceil(durationSec / CYCLE_SEC - 1e-9);
  const totalUnits = cycles + (n - 1);
  const base = Math.floor(totalUnits / n);
  let rem = totalUnits - base * n;
  const plan = [];
  let cursor = 0; // output time in cycles
  for (let k = 0; k < n; k++) {
    const len = base + (rem > 0 ? 1 : 0);
    if (rem > 0) rem--;
    const start = k === 0 ? 0 : cursor - 1; // starts during previous phase's last cycle
    plan.push({
      key: skyKeys[k],
      cycles: len,
      start: start * CYCLE_SEC,
      fadeIn: k === 0 ? 0 : CYCLE_SEC,
      end: (start + len) * CYCLE_SEC,
      fadeOutStart: (start + len - 1) * CYCLE_SEC,
      chapterStart: k === 0 ? 0 : (start + 0.5) * CYCLE_SEC,
    });
    cursor = start + len;
  }
  return { plan, cycles };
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
  const isLong = opts.durationSec > SHORT_PATH_MAX_SEC;

  if (opts.loop && isLong && opts.durationSec % CYCLE_SEC !== 0) {
    const rounded = Math.ceil(opts.durationSec / CYCLE_SEC) * CYCLE_SEC;
    log(`  Note: --loop rounds ${opts.durationSec}s up to ${rounded}s so the 60 s wave cycle wraps cleanly.`);
    opts.durationSec = rounded;
  }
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
  log(`  Video path: ${isLong ? 'long (60 s cycles + ffmpeg filtergraph)' : 'short (exact frame-by-frame)'}`);

  // Sky plan: decided before the audio so the engine's circadian phase follows the sky on screen.
  const circadianKeys = ['dawn', 'day', 'golden', 'moonlit'];
  let skyKeys = pinnedSky ? [pinnedSky] : circadianKeys.slice();
  let useLong = isLong;
  if (useLong && !pinnedSky) {
    if (opts.loop) skyKeys = [...circadianKeys, 'dawn'];
    const cycles = Math.ceil(opts.durationSec / CYCLE_SEC - 1e-9);
    if (cycles < skyKeys.length + 1) useLong = false; // too short for one full cycle per phase
  }
  const phasePlan = useLong ? planPhases(skyKeys, opts.durationSec).plan : null;
  let skySchedule;
  if (pinnedSky) skySchedule = [{ at: 0, key: pinnedSky }];
  else if (phasePlan) skySchedule = phasePlan.map((p) => ({ at: p.chapterStart, key: p.key }));
  else skySchedule = circadianKeys.map((key, k) => ({ at: (k * opts.durationSec) / circadianKeys.length, key }));

  const bridge = new Bridge();
  await bridge.listen();
  const timings = {};

  try {
    // 1. Audio
    let t0 = Date.now();
    const audio = await renderAudio(workDir, opts, tables, skySchedule);
    timings.audio = Date.now() - t0;
    const energy = smoothEnergy(audio.env, opts.fps, opts.loop);
    fs.writeFileSync(
      path.join(outDir, 'envelope.json'),
      JSON.stringify({
        fps: opts.fps,
        frames: energy.length,
        note: 'rms: raw mono RMS per video frame of the final audio; energy: smoothed 0..1 curve that drives the wave',
        rms: Array.from(audio.env, (v) => Number(v.toFixed(5))),
        energy: Array.from(energy, (v) => Number(v.toFixed(4))),
      }),
    );
    fs.writeFileSync(path.join(outDir, 'audio-stats.json'), JSON.stringify({ engine: 'SoneDSP C++20 native', ...audio.stats }, null, 2));
    const st = audio.stats;
    log(
      `  Audio done in ${fmtSec(timings.audio)} (DSP ${st.renderSec.toFixed(2)}s, ${st.realtimeX.toFixed(0)}x real time)` +
        `, peak ${st.peakDb.toFixed(2)} dBFS, RMS ${st.rmsDb.toFixed(1)} dBFS, ${st.faultCount} faults` +
        (!audio.binaural
          ? ''
          : st.deliveryMode === 1
            ? `, stereo binaural L ${st.leftEarHz.toFixed(1)} Hz / R ${st.rightEarHz.toFixed(1)} Hz`
            : `, ${preset.hzLabel} quadrature AM delivery on a ${st.leftEarHz.toFixed(1)} Hz carrier`),
    );

    if (opts.audioOnly) {
      const flacPath = path.join(outDir, 'audio.flac');
      const ff = startFfmpeg(['-f', 's16le', '-ar', String(SAMPLE_RATE), '-ac', '2', '-i', path.join(workDir, 'audio.s16le'), '-c:a', 'flac', flacPath], 'flac');
      ff.proc.stdin.end();
      await ff.exited;
      if (!opts.keepWork) await fs.promises.rm(workDir, { recursive: true, force: true });
      log(`\n  Done in ${fmtSec(Date.now() - tStart)} (audio only)\n  audio.flac     ${flacPath}\n  envelope.json  ${path.join(outDir, 'envelope.json')}`);
      return;
    }

    // Shared visual job fields
    const baseVisual = {
      fps: opts.fps,
      durationSec: opts.durationSec,
      loop: opts.loop,
      modeName: preset.modeName,
      hzLabel: preset.hzLabel,
      waveMode: preset.waveMode,
      noiseTone: preset.noiseTone ?? null,
      carrierOmega: preset.carrierOmega ?? 0.42,
      pomodoro: opts.pomodoro,
      seed: 9100 + PRESET_IDS.indexOf(opts.preset) * 131,
    };

    // 2. Thumbnail
    t0 = Date.now();
    const thumbPath = path.join(outDir, 'thumbnail.png');
    const thumbTags = [preset.tag];
    if (opts.loop) thumbTags.push('24/7');
    else if (opts.pomodoro) thumbTags.push(`${opts.pomodoro.workMin}/${opts.pomodoro.breakMin}`);
    else if (opts.durationSec >= 3600) thumbTags.push(formatDurationWords(opts.durationSec));
    thumbTags.push('Zero ads');
    const thumbId = nextJobId('thumb');
    await runChromeJob(bridge, workDir, {
      id: thumbId,
      html: visualHtml({
        ...baseVisual,
        kind: 'thumbnail',
        jobId: thumbId,
        thumbSky: pinnedSky ?? 'golden',
        thumbTitle: preset.thumbTitle,
        thumbWaveMode: preset.thumbWaveMode,
        sealMode: preset.thumbWaveMode,
        thumbTags,
      }),
      handlers: { onPng: async (buf) => fs.writeFileSync(thumbPath, buf) },
    });
    timings.thumbnail = Date.now() - t0;
    const thumbBytes = fs.statSync(thumbPath).size;
    log(`  Thumbnail done in ${fmtSec(timings.thumbnail)} (${(thumbBytes / 1e6).toFixed(2)} MB${thumbBytes > 2e6 ? ', over the 2 MB YouTube limit' : ''})`);

    // 3. Video
    t0 = Date.now();
    const videoPath = path.join(outDir, 'video.mp4');
    const audioPath = path.join(workDir, 'audio.s16le');
    const audioIn = ['-f', 's16le', '-ar', String(SAMPLE_RATE), '-ac', '2', '-i', audioPath];

    if (!useLong) {
      const frameCount = Math.round(opts.durationSec * opts.fps);
      const job = { ...baseVisual, kind: 'frames', jobId: nextJobId('frames'), skyKeys: pinnedSky ? [pinnedSky] : circadianKeys, frameCount, energy: Array.from(energy, (v) => Number(v.toFixed(4))) };
      const args = [
        '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${W}x${H}`, '-framerate', String(opts.fps), '-i', 'pipe:0',
        ...audioIn,
        '-map', '0:v', '-map', '1:a', '-vf', TO_709,
        ...x264Final(opts.fps), ...AAC,
        '-t', String(opts.durationSec), '-movflags', '+faststart', videoPath,
      ];
      await streamFramesToFfmpeg(bridge, workDir, job, args, 'frames', {
        frameBytes: W * H * 4,
        onProgress: progressPrinter('Frames', frameCount),
      });
    } else {
      const plan = phasePlan;
      const cycleFrames = CYCLE_SEC * opts.fps;
      const uniqueKeys = [...new Set(plan.map((p) => p.key))];
      log(`  Phase plan: ${plan.map((p) => `${p.key} x${p.cycles}`).join(', ')} (cycles of ${CYCLE_SEC}s, xfade ${CYCLE_SEC}s)`);

      // 3a. One lossless seamless cycle per sky, rendered in parallel
      const cyclePaths = {};
      const cycleProgress = new Map();
      const printCycles = () => {
        const doneFrames = [...cycleProgress.values()].reduce((a, b) => a + b, 0);
        process.stdout.write(`\r  Wave cycles: ${doneFrames}/${uniqueKeys.length * cycleFrames} frames across ${uniqueKeys.length} sky phase(s)   `);
      };
      // Every sky shares ONE periodic energy cycle, taken from the real audio
      // after the intro and detrended so frame N wraps onto frame 0. Shared
      // motion keeps a single wave on screen while two skies cross-fade.
      const winStart = Math.round(Math.min(30, Math.max(0, opts.durationSec - CYCLE_SEC - 1)) * opts.fps);
      const slice = Array.from({ length: cycleFrames }, (_, f) => energy[Math.min(energy.length - 1, winStart + f)] ?? 0.5);
      const endNext = energy[Math.min(energy.length - 1, winStart + cycleFrames)] ?? slice[0];
      const drift = endNext - slice[0];
      const periodic = slice.map((v, f) => Number(Math.min(1, Math.max(0, v - (drift * f) / cycleFrames)).toFixed(4)));

      await Promise.all(
        uniqueKeys.map(async (key, idx) => {
          const job = {
            ...baseVisual,
            kind: 'cycle',
            jobId: nextJobId(`cycle-${key}`),
            skyKeys: [key],
            seed: baseVisual.seed + idx * 97,
            cycleSec: CYCLE_SEC,
            frameCount: cycleFrames,
            energy: periodic,
          };
          const out = path.join(workDir, `cycle-${key}.mp4`);
          cyclePaths[key] = out;
          const args = [
            '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${W}x${H}`, '-framerate', String(opts.fps), '-i', 'pipe:0',
            '-vf', TO_709, '-c:v', 'libx264', '-preset', 'ultrafast', '-qp', '0', ...COLOR_OUT, out,
          ];
          await streamFramesToFfmpeg(bridge, workDir, job, args, `cycle ${key}`, {
            frameBytes: W * H * 4,
            onProgress: (n) => {
              cycleProgress.set(key, n);
              printCycles();
            },
          });
        }),
      );
      process.stdout.write('\n');
      timings.cycles = Date.now() - t0;
      log(`  Wave cycles done in ${fmtSec(timings.cycles)}`);

      // Sky label PNGs (one Chrome page, one PNG per sky)
      const labelPaths = {};
      const labelsId = nextJobId('labels');
      await runChromeJob(bridge, workDir, {
        id: labelsId,
        html: visualHtml({ ...baseVisual, kind: 'labels', jobId: labelsId, skyKeys: uniqueKeys }),
        handlers: {
          onPng: async (buf, key) => {
            labelPaths[key] = path.join(workDir, `label-${key}.png`);
            fs.writeFileSync(labelPaths[key], buf);
          },
        },
      });

      // 3b. Final single-pass filtergraph: looped cycles + xfade chain + 1 fps clock strip + audio
      const t1 = Date.now();
      const stripFrames = Math.ceil(opts.durationSec) + 1;
      const inputs = ['-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${STRIP.w}x${STRIP.h}`, '-framerate', '1', '-i', 'pipe:0'];
      for (const p of plan) inputs.push('-stream_loop', '-1', '-t', String(p.cycles * CYCLE_SEC), '-i', cyclePaths[p.key]);
      for (const p of plan) inputs.push('-loop', '1', '-framerate', String(opts.fps), '-t', String(opts.durationSec), '-i', labelPaths[p.key]);
      inputs.push(...audioIn);
      const labelBase = plan.length + 1;
      const audioIndex = plan.length * 2 + 1;

      const filters = [];
      let last = '[1:v]';
      let cumCycles = plan[0].cycles;
      for (let k = 1; k < plan.length; k++) {
        const offset = (cumCycles - 1) * CYCLE_SEC;
        const label = `[x${k}]`;
        filters.push(`${last}[${k + 1}:v]xfade=transition=fade:duration=${CYCLE_SEC}:offset=${offset}${label}`);
        last = label;
        cumCycles = cumCycles + plan[k].cycles - 1;
      }
      // Sky labels: label k shows from the midpoint of its fade-in to the midpoint
      // of the next sky's fade-in, with short alpha fades and no overlap.
      for (let k = 0; k < plan.length; k++) {
        const a = k === 0 ? 0 : plan[k].start + CYCLE_SEC / 2;
        const b = k === plan.length - 1 ? opts.durationSec + 1 : plan[k + 1].start + CYCLE_SEC / 2;
        const fades = [];
        if (k > 0) fades.push(`fade=t=in:st=${a}:d=${LABEL_FADE_SEC}:alpha=1`);
        if (k < plan.length - 1) fades.push(`fade=t=out:st=${b - LABEL_FADE_SEC}:d=${LABEL_FADE_SEC}:alpha=1`);
        filters.push(
          `[${labelBase + k}:v]format=rgba${fades.length ? ',' + fades.join(',') : ''},scale=out_color_matrix=bt709:out_range=tv,format=yuva420p[lab${k}]`,
        );
        filters.push(`${last}[lab${k}]overlay=x=${LABEL_BOX.x}:y=${LABEL_BOX.y}:enable='between(t,${a},${b})':format=yuv420[lo${k}]`);
        last = `[lo${k}]`;
      }
      filters.push(`[0:v]scale=out_color_matrix=bt709:out_range=tv,format=yuva420p[strip]`);
      filters.push(`${last}[strip]overlay=x=${STRIP.x}:y=${STRIP.y}:eof_action=repeat:format=yuv420,format=yuv420p[v]`);

      const args = [
        ...inputs,
        '-filter_complex', filters.join(';'),
        '-map', '[v]', '-map', `${audioIndex}:a`,
        ...x264Final(opts.fps), ...AAC,
        '-t', String(opts.durationSec), '-movflags', '+faststart', videoPath,
      ];
      const stripJob = {
        ...baseVisual,
        kind: 'strip',
        jobId: nextJobId('strip'),
        skyKeys,
        strip: STRIP,
        frameCount: stripFrames,
        phasePlan: plan,
      };
      const encodeProgress = progressPrinter('Final encode (clock seconds)', stripFrames);
      await streamFramesToFfmpeg(bridge, workDir, stripJob, args, 'final encode', {
        frameBytes: STRIP.w * STRIP.h * 4,
        onProgress: encodeProgress,
      });
      timings.encode = Date.now() - t1;
      log(`  Final encode done in ${fmtSec(timings.encode)}`);
    }
    timings.video = Date.now() - t0;

    // 3c. Loop streams: lossless gapless audio for the RTMP restreamer.
    // AAC adds encoder priming, so `-stream_loop -1 -c copy` on the MP4 drops
    // ~9 ms of audio at every wrap. FLAC loops sample-exact; the streamer
    // copies the video and re-encodes only this audio (negligible CPU).
    if (opts.loop) {
      const flacPath = path.join(outDir, 'stream-audio.flac');
      const ff = startFfmpeg(['-f', 's16le', '-ar', String(SAMPLE_RATE), '-ac', '2', '-i', audioPath, '-c:a', 'flac', flacPath], 'flac');
      ff.proc.stdin.end();
      await ff.exited;
    }

    // 4. Metadata
    const meta = buildMetadata(preset, { ...opts, phasePlan, breakMix: audio.breakMix, waveFollowsAudio: !useLong });
    fs.writeFileSync(path.join(outDir, 'metadata.txt'), meta.text);

    if (!opts.keepWork) {
      await new Promise((r) => setTimeout(r, 800));
      await fs.promises.rm(workDir, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 }).catch((err) => {
        log(`  Note: could not remove ${workDir} (${err.code ?? err.message}); delete it by hand.`);
      });
    }

    const total = Date.now() - tStart;
    log(`\n  Done in ${fmtSec(total)} (audio ${fmtSec(timings.audio)}, video ${fmtSec(timings.video)})`);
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
