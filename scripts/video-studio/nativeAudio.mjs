/**
 * Native audio for the Sone Video Studio.
 *
 * Builds (and caches) the C++20 renderer `sone_video_audio.cpp` against the
 * shared DSP core, builds (and caches) the PCM sample pack from
 * public/samples, and runs one continuous render that streams s16le PCM and a
 * per-video-frame RMS envelope to disk.
 *
 * Every engine config is packed by the app's own packEngineConfig()
 * (src/audio/wasmConfigPack.ts), so the video hears the same SoneEngineConfig
 * as the live app.
 */
import { execFileSync, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const DSP_DIR = path.join(ROOT, 'shared/SoneAudio/Sources/SoneDSP');
const SAMPLES_DIR = path.join(ROOT, 'public/samples');
const CACHE_DIR = path.join(__dirname, '.cache');
const BIN_PATH = path.join(CACHE_DIR, 'sone_video_audio');
const CLI_SRC = path.join(__dirname, 'sone_video_audio.cpp');
const PACK_PATH = path.join(CACHE_DIR, 'samples.sonp');
const PACK_META = path.join(CACHE_DIR, 'samples.sonp.json');
const FFMPEG = fs.existsSync('/opt/homebrew/bin/ffmpeg') ? '/opt/homebrew/bin/ffmpeg' : 'ffmpeg';

/** Bump when the pack layout or the decode/trim rules below change. */
const PACK_VERSION = 2;
const PACK_DECODE_RATE = 44100;

// -----------------------------------------------------------------------------
// Renderer binary
// -----------------------------------------------------------------------------
function newestMtime(dir) {
  let newest = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) newest = Math.max(newest, newestMtime(full));
    else newest = Math.max(newest, fs.statSync(full).mtimeMs);
  }
  return newest;
}

/** Compiles the renderer when the binary is missing or older than its sources. */
export function ensureRenderer(log = console.log) {
  fs.mkdirSync(CACHE_DIR, { recursive: true });
  const srcMtime = Math.max(fs.statSync(CLI_SRC).mtimeMs, newestMtime(DSP_DIR));
  if (fs.existsSync(BIN_PATH) && fs.statSync(BIN_PATH).mtimeMs >= srcMtime) return BIN_PATH;
  log('  Compiling the native audio renderer (clang++ -std=c++20 -O3)...');
  const tmp = `${BIN_PATH}.tmp-${process.pid}`;
  execFileSync(
    'clang++',
    [
      '-std=c++20',
      '-O3',
      '-fno-exceptions',
      '-fno-rtti',
      '-ffp-contract=off',
      `-I${path.join(DSP_DIR, 'include')}`,
      `-I${path.join(DSP_DIR, 'src')}`,
      CLI_SRC,
      path.join(DSP_DIR, 'src/sone_engine.cpp'),
      '-o',
      tmp,
    ],
    { stdio: 'inherit' },
  );
  fs.renameSync(tmp, BIN_PATH);
  return BIN_PATH;
}

// -----------------------------------------------------------------------------
// PCM sample pack (same layout as scripts/audio-eval/run-native-eval.mjs)
// -----------------------------------------------------------------------------
const BANK = { piano: 0, rhodes: 1, bass: 2, shimmer: 3, cello: 4, guitar: 5, drums: 6, atmosphere: 7 };
const DRUM_ORDER = ['kick', 'snare', 'rim', 'hatClosed', 'hatOpen', 'shaker'];
const DRUM_KIND = { kick: 0, snare: 1, rim: 2, hatClosed: 3, hatOpen: 4, shaker: 5 };
const INSTRUMENT_ORDER = ['piano', 'rhodes', 'bass', 'shimmer', 'guitar', 'cello'];
const STEREO_BANKS = new Set(['piano', 'rhodes', 'drums', 'atmosphere']);
const ATMOSPHERES = [
  { key: 'rain', index: 3 },
  { key: 'vinyl', index: 4 },
  { key: 'fire', index: 5 },
  { key: 'wind', index: 6 },
  { key: 'waves', index: 7 },
  { key: 'thunder', index: 8 },
];

function decodeToFloat(file, channels) {
  return new Promise((resolve, reject) => {
    const proc = spawn(
      FFMPEG,
      ['-v', 'error', '-i', file, '-f', 'f32le', '-acodec', 'pcm_f32le', '-ac', String(channels), '-ar', String(PACK_DECODE_RATE), 'pipe:1'],
      { stdio: ['ignore', 'pipe', 'pipe'] },
    );
    const chunks = [];
    let stderr = '';
    proc.stdout.on('data', (c) => chunks.push(c));
    proc.stderr.on('data', (d) => (stderr += d));
    proc.on('error', reject);
    proc.on('close', (code) => {
      if (code !== 0) return reject(new Error(`ffmpeg could not decode ${file}: ${stderr}`));
      const raw = Buffer.concat(chunks);
      resolve(new Float32Array(raw.buffer, raw.byteOffset, raw.byteLength / 4));
    });
  });
}

/**
 * First frame above about -56 dBFS, capped at 4096 frames. Skips MP3 encoder
 * priming so attacks land on the beat. Same rule as findOnset() in
 * src/audio/wasmBackend.ts.
 */
function findOnset(channels, length) {
  const limit = Math.min(length, 4096);
  for (let i = 0; i < limit; i++) {
    for (const ch of channels) if (Math.abs(ch[i]) > 0.0015) return Math.max(0, i - 32);
  }
  return 0;
}

/** Sample jobs in the app's registration order: drums, instruments, atmospheres. */
function sampleJobs(manifest) {
  const vel = (v) => (v === 'soft' ? 0 : 1);
  const jobs = [];
  for (const drum of DRUM_ORDER) {
    for (const e of manifest.drums?.[drum] ?? []) {
      if (e.url) jobs.push({ url: e.url, bankName: 'drums', midi: DRUM_KIND[drum], vel: vel(e.vel), tune: 0 });
    }
  }
  for (const name of INSTRUMENT_ORDER) {
    for (const e of manifest.instruments?.[name] ?? []) {
      if (e.url && typeof e.midi === 'number') {
        jobs.push({ url: e.url, bankName: name, midi: e.midi, vel: vel(e.vel), tune: e.tuneCents ?? 0 });
      }
    }
  }
  for (const a of ATMOSPHERES) {
    jobs.push({ url: `/samples/atmosphere/${a.key}.mp3`, bankName: 'atmosphere', midi: a.index, vel: 1, tune: 0 });
  }
  return jobs;
}

async function prepare(job) {
  const file = path.join(SAMPLES_DIR, job.url.replace(/^\/samples\//, ''));
  if (!fs.existsSync(file)) return null;
  const stereo = STEREO_BANKS.has(job.bankName);
  const data = await decodeToFloat(file, stereo ? 2 : 1);
  const ch = stereo ? 2 : 1;
  const total = Math.floor(data.length / ch);
  const left = new Float32Array(total);
  const right = stereo ? new Float32Array(total) : null;
  for (let i = 0; i < total; i++) {
    left[i] = data[i * ch];
    if (right) right[i] = data[i * ch + 1];
  }
  // Atmosphere beds play through random-offset grains, so they keep their head.
  const start = job.bankName === 'atmosphere' ? 0 : findOnset(right ? [left, right] : [left], total);
  const frames = total - start;
  if (frames < 64) return null;
  return {
    bank: BANK[job.bankName],
    midi: job.midi,
    vel: job.vel,
    tune: job.tune,
    ch,
    left: left.subarray(start),
    right: right ? right.subarray(start) : null,
    frames,
  };
}

/** Builds the PCM pack once; rebuilds when manifest.json or the pack rules change. */
export async function ensureSamplePack(log = console.log) {
  fs.mkdirSync(CACHE_DIR, { recursive: true });
  const manifestText = fs.readFileSync(path.join(SAMPLES_DIR, 'manifest.json'), 'utf8');
  const manifestHash = crypto.createHash('sha256').update(manifestText).digest('hex');
  try {
    const meta = JSON.parse(fs.readFileSync(PACK_META, 'utf8'));
    if (meta.version === PACK_VERSION && meta.manifestHash === manifestHash && fs.existsSync(PACK_PATH) && fs.statSync(PACK_PATH).size === meta.bytes) {
      return { path: PACK_PATH, count: meta.count, bytes: meta.bytes, cached: true };
    }
  } catch {
    // no usable cache: build it
  }

  const manifest = JSON.parse(manifestText);
  const jobs = sampleJobs(manifest);
  log(`  Decoding ${jobs.length} bundled samples into the native PCM pack (one time)...`);
  const prepared = new Array(jobs.length);
  let next = 0;
  const workers = Math.max(2, Math.min(8, os.cpus().length));
  await Promise.all(
    Array.from({ length: workers }, async () => {
      while (next < jobs.length) {
        const i = next++;
        prepared[i] = await prepare(jobs[i]);
      }
    }),
  );
  const entries = prepared.filter(Boolean);

  const tmp = `${PACK_PATH}.tmp-${process.pid}`;
  const fd = fs.openSync(tmp, 'w');
  const hdr = Buffer.alloc(8);
  hdr.writeUInt32LE(0x534f4e50, 0);
  hdr.writeUInt32LE(entries.length, 4);
  fs.writeSync(fd, hdr);
  for (const e of entries) {
    const h = Buffer.alloc(28);
    h.writeInt32LE(e.bank, 0);
    h.writeInt32LE(e.midi, 4);
    h.writeInt32LE(e.vel, 8);
    h.writeFloatLE(e.tune, 12);
    h.writeFloatLE(PACK_DECODE_RATE, 16);
    h.writeInt32LE(e.ch, 20);
    h.writeUInt32LE(e.frames, 24);
    fs.writeSync(fd, h);
    fs.writeSync(fd, Buffer.from(e.left.buffer, e.left.byteOffset, e.left.byteLength));
    if (e.right) fs.writeSync(fd, Buffer.from(e.right.buffer, e.right.byteOffset, e.right.byteLength));
  }
  fs.closeSync(fd);
  fs.renameSync(tmp, PACK_PATH);
  const bytes = fs.statSync(PACK_PATH).size;
  fs.writeFileSync(PACK_META, JSON.stringify({ version: PACK_VERSION, manifestHash, count: entries.length, bytes }, null, 2));
  log(`  Packed ${entries.length} samples (${(bytes / 1e6).toFixed(1)} MB)`);
  return { path: PACK_PATH, count: entries.length, bytes, cached: false };
}

// -----------------------------------------------------------------------------
// Engine configs (app parity)
// -----------------------------------------------------------------------------
const ATMOSPHERE_KEYS = ['brown', 'pink', 'white', 'rain', 'vinyl', 'fire', 'wind', 'waves', 'thunder', 'bowl'];

/** Same defaults as cloneConfig() in src/audio/engine.ts. */
export function cloneMix(config) {
  const noise = {};
  for (const k of ATMOSPHERE_KEYS) noise[k] = config.noise?.[k] ?? 0;
  return {
    mode: config.mode,
    masterVolume: config.masterVolume,
    music: {
      ...config.music,
      drumsEnabled: config.music.drumsEnabled ?? true,
      lofiGroove: config.music.lofiGroove ?? 'auto',
      lofiTimbre: config.music.lofiTimbre ?? 'auto',
      melodyEnabled: config.music.melodyEnabled ?? true,
      ambientChapter: config.music.ambientChapter ?? 'auto',
      palette: config.music.palette ?? 'auto',
    },
    binaural: {
      ...config.binaural,
      toneStyle: config.binaural.toneStyle ?? 'velvet',
      deliveryMode: config.binaural.deliveryMode ?? 'auto',
    },
    neural: { ...config.neural, rhythmLock: Boolean(config.neural.rhythmLock) },
    noise,
    noiseTone: structuredClone(config.noiseTone ?? { warmth: 0.5, motion: 0.5, meander: false, perSound: {} }),
  };
}

/** The AudioMixConfig that the matching sone.audio page starts with. */
export function buildPresetMix({ MODE_PRESETS, SEO_ROUTES }, presetId) {
  const fromRoute = (slug) => {
    const route = SEO_ROUTES.find((r) => r.slug === slug);
    if (!route) throw new Error(`Missing SEO route ${slug}`);
    const mix = cloneMix(MODE_PRESETS[route.preset.mode]);
    // App.tsx applies the route's atmospheres on top of the mode preset.
    Object.assign(mix.noise, route.preset.atmospheres ?? {});
    return mix;
  };
  switch (presetId) {
    case 'brown-noise':
      return fromRoute('/brown-noise');
    case 'rain':
      return fromRoute('/rain');
    case 'steady':
      return cloneMix(MODE_PRESETS.focus);
    case 'pulse':
      return cloneMix(MODE_PRESETS['adhd-beta']);
    case 'lucid':
      return cloneMix(MODE_PRESETS['adhd-gamma']);
    case 'drift':
      return cloneMix(MODE_PRESETS.relax);
    default:
      throw new Error(`Unknown preset: ${presetId}`);
  }
}

/** DspEngineParams the way AudioEngine.buildDspParams() fills them while playing. */
export function engineParams(mix, circadianPhase) {
  return {
    mix,
    isPlaying: true,
    // Headphones: true stereo binaural delivery (no isochronic fallback).
    outputRoute: 'headphones',
    circadianPhase,
    masterWarmth: 0,
    sleepFadeGain: 1,
    // The DSP core counts play age itself; 0 never resets a running count.
    sessionAgeSec: 0,
    userLockedKey: false,
    pressingActive: false,
    pressingRootHz: 0,
    neuralBypass: false,
    arcBeatHz: null,
    arcNeuralHz: null,
    palette: mix.music.palette ?? 'auto',
    neuralRhythmLock: Boolean(mix.neural.rhythmLock),
  };
}

const packedLine = (floats) => Array.from(floats, (v) => (Number.isInteger(v) ? String(v) : v.toPrecision(9))).join(' ');

// -----------------------------------------------------------------------------
// Render
// -----------------------------------------------------------------------------
/**
 * Runs one continuous native render.
 *
 * @param {object} o
 * @param {Float32Array} o.initialConfig packed config for frame 0
 * @param {{frame:number, config?:Float32Array, chime?:number}[]} o.events render-frame events
 * @returns {Promise<{stats: object, env: Float32Array}>}
 */
export async function renderNativeAudio(o) {
  const jobPath = path.join(o.workDir, 'audio-job.txt');
  const envPath = path.join(o.workDir, 'audio-env.f32');
  const lines = [
    `rate ${o.sampleRate}`,
    `seed ${o.seedLo >>> 0} ${o.seedHi >>> 0}`,
    `warm_frames ${o.warmFrames}`,
    `program_frames ${o.programFrames}`,
    `xfade_frames ${o.xfadeFrames}`,
    `env_hop ${o.sampleRate / o.fps}`,
    `dsp_block ${o.dspBlock ?? 128}`,
    `io_block ${o.ioBlock ?? 4096}`,
    `pack ${o.packPath}`,
    `require_samples ${o.requireSamples ? 1 : 0}`,
    `pcm_out ${o.pcmPath}`,
    `env_out ${envPath}`,
    `config ${packedLine(o.initialConfig)}`,
  ];
  for (const ev of o.events) {
    if (ev.config) lines.push(`event ${ev.frame} config ${packedLine(ev.config)}`);
    if (ev.chime !== undefined) lines.push(`event ${ev.frame} chime ${ev.chime}`);
  }
  fs.writeFileSync(jobPath, `${lines.join('\n')}\n`);

  const stdout = await new Promise((resolve, reject) => {
    const proc = spawn(o.binPath, [jobPath], { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let errText = '';
    let partial = '';
    proc.stdout.on('data', (d) => (out += d));
    proc.stderr.on('data', (d) => {
      partial += d.toString();
      const parts = partial.split('\n');
      partial = parts.pop();
      for (const line of parts) {
        const m = /^progress (\d+) (\d+) ([\d.]+)$/.exec(line);
        if (m) o.onProgress?.(Number(m[1]), Number(m[2]), Number(m[3]));
        else errText += `${line}\n`;
      }
    });
    proc.on('error', reject);
    proc.on('close', (code) => {
      if (code !== 0) reject(new Error(`sone_video_audio exited ${code}\n${errText}`));
      else resolve(out);
    });
  });

  const stats = JSON.parse(stdout.trim().split('\n').pop());
  const envBuf = fs.readFileSync(envPath);
  const env = new Float32Array(envBuf.buffer.slice(envBuf.byteOffset, envBuf.byteOffset + envBuf.byteLength));
  return { stats, env };
}
