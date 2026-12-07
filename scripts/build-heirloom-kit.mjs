#!/usr/bin/env node
/**
 * Builds Sone's Phase 2 Heirloom Studio Sample Kit (100% CC0 / CC-BY 3.0).
 *
 * Downloads raw studio FLAC/WAV/M4A masters from verified open GitHub repos into /tmp/sone-raw-samples,
 * trims leading silence, applies clean acoustic tail fades + studio peak normalization,
 * encodes compact 44.1 kHz stereo MP3s into public/samples/, and generates public/samples/manifest.json.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const OUT_DIR = path.join(ROOT, 'public/samples');
const RAW_DIR = '/tmp/sone-raw-samples';

const SALAMANDER_BASE =
  'https://raw.githubusercontent.com/sfzinstruments/SalamanderGrandPiano/master/Samples';
const WURLITZER_BASE =
  'https://raw.githubusercontent.com/sfzinstruments/GregSullivan.E-Pianos/master/Wurlitzer%20EP200/Samples';
const SMOLKEN_BASE =
  'https://raw.githubusercontent.com/danigb/samples/master/audio/dsmolken/double-bass/pizz';
const VCSL_BASE = 'https://raw.githubusercontent.com/sgossner/VCSL/master';
const PEARL_BASE =
  'https://raw.githubusercontent.com/oramics/sampled/master/DRUMS/pearl-master-studio/samples';
const CELLO_BASE =
  'https://raw.githubusercontent.com/sfzinstruments/karoryfer-bigcat.cello/master/Samples/sus';
const GUITAR_BASE =
  'https://raw.githubusercontent.com/sfzinstruments/karoryfer.shinyguitar/master/Samples/acoustic';

// 1. Piano: Salamander Yamaha C5 Grand (CC-BY 3.0) — 11 minor-third anchors x 2 real velocity layers (v3 pp, v8 mf)
const PIANO_NOTES = [
  { midi: 36, note: 'C2', fileBase: 'C2' },
  { midi: 39, note: 'Eb2', fileBase: 'D%232' },
  { midi: 42, note: 'Gb2', fileBase: 'F%232' },
  { midi: 45, note: 'A2', fileBase: 'A2' },
  { midi: 48, note: 'C3', fileBase: 'C3' },
  { midi: 51, note: 'Eb3', fileBase: 'D%233' },
  { midi: 54, note: 'Gb3', fileBase: 'F%233' },
  { midi: 57, note: 'A3', fileBase: 'A3' },
  { midi: 60, note: 'C4', fileBase: 'C4' },
  { midi: 63, note: 'Eb4', fileBase: 'D%234' },
  { midi: 66, note: 'Gb4', fileBase: 'F%234' },
  { midi: 69, note: 'A4', fileBase: 'A4' },
  { midi: 72, note: 'C5', fileBase: 'C5' },
];

// 2. Electric Piano (rhodes slot): Greg Sullivan Wurlitzer EP200 (CC-BY 3.0) — real pp + mp with SFZ tuneCents
const WURLITZER_SOFT = [
  { midi: 33, note: 'A1', file: 'a1pp.flac', tuneCents: -5 },
  { midi: 44, note: 'Ab2', file: 'ab2pp.flac', tuneCents: -8 },
  { midi: 51, note: 'Eb3', file: 'eb3pp.flac', tuneCents: -10 },
  { midi: 56, note: 'Ab3', file: 'ab3pp.flac', tuneCents: -12 },
  { midi: 61, note: 'Db4', file: 'db4pp.flac', tuneCents: -2 },
  { midi: 67, note: 'G4', file: 'g4pp.flac', tuneCents: -2 },
  { midi: 73, note: 'Db5', file: 'db5pp.flac', tuneCents: -5 },
];

const WURLITZER_MED = [
  { midi: 33, note: 'A1', file: 'a1mp.flac', tuneCents: -5 },
  { midi: 40, note: 'E2', file: 'e2mp.flac', tuneCents: -4 },
  { midi: 45, note: 'A2', file: 'a2mp.flac', tuneCents: -2 },
  { midi: 51, note: 'Eb3', file: 'eb3mp.flac', tuneCents: -9 },
  { midi: 56, note: 'Ab3', file: 'ab3mp.flac', tuneCents: -8 },
  { midi: 61, note: 'Db4', file: 'db4mp.flac', tuneCents: 4 },
  { midi: 66, note: 'Gb4', file: 'gb4mp.flac', tuneCents: 7 },
  { midi: 71, note: 'B4', file: 'b4mp.flac', tuneCents: -5 },
  { midi: 73, note: 'Db5', file: 'db5mp.flac', tuneCents: 3 },
];

// 3. Acoustic Upright Bass: D. Smolken Rubner Double Bass Pizzicato (CC0 1.0)
const BASS_NOTES = [
  { midi: 27, note: 'Eb1', slug: 'eb1' },
  { midi: 31, note: 'G1', slug: 'g1' },
  { midi: 34, note: 'Bb1', slug: 'bb1' },
  { midi: 38, note: 'D2', slug: 'd2' },
  { midi: 41, note: 'F2', slug: 'f2' },
  { midi: 45, note: 'A2', slug: 'a2' },
  { midi: 48, note: 'C3', slug: 'c3' },
];

// 4. Shimmer: Versilian VCSL Vibraphone Soft Yarn Mallets (CC0 1.0)
// Note: VCSL vibraphone files are named in C3=middle-C (Yamaha) or C4=middle-C; we verify Hz after download!
const VIBES_NOTES = [
  { midi: 48, note: 'C3', fileV1: 'Vibes_soft_C3_v1_rr2_Main.wav', fileV2: 'Vibes_soft_C3_v2_rr1_Main.wav' },
  { midi: 52, note: 'E3', fileV1: 'Vibes_soft_E3_v1_rr2_Main.wav', fileV2: 'Vibes_soft_E3_v2_rr1_Main.wav' },
  { midi: 55, note: 'G3', fileV1: 'Vibes_soft_G3_v1_rr1_Main.wav', fileV2: 'Vibes_soft_G3_v2_rr1_Main.wav' },
  { midi: 59, note: 'B3', fileV1: 'Vibes_soft_B3_v1_rr1_Main.wav', fileV2: 'Vibes_soft_B3_v2_rr1_Main.wav' },
  { midi: 62, note: 'D4', fileV1: 'Vibes_soft_D4_v1_rr1_Main.wav', fileV2: 'Vibes_soft_D4_v2_rr1_Main.wav' },
  { midi: 65, note: 'F4', fileV1: 'Vibes_soft_F4_v1_rr1_Main.wav', fileV2: 'Vibes_soft_F4_v2_rr1_Main.wav' },
  { midi: 69, note: 'A4', fileV1: 'Vibes_soft_A4_v1_rr1_Main.wav', fileV2: 'Vibes_soft_A4_v2_rr1_Main.wav' },
  { midi: 72, note: 'C5', fileV1: 'Vibes_soft_C5_v1_rr1_Main.wav', fileV2: 'Vibes_soft_C5_v2_rr1_Main.wav' },
  { midi: 76, note: 'E5', fileV1: 'Vibes_soft_E5_v1_rr1_Main.wav', fileV2: 'Vibes_soft_E5_v2_rr1_Main.wav' },
];

// 6. Intimate Bowed Solo Cello: Karoryfer + Bigcat Cello Sustains (CC0 1.0)
// Source files use Yamaha octave numbering (C1 = scientific C2 = 65.4 Hz = MIDI 36), verified by FFT!
const CELLO_NOTES = [
  { midi: 36, note: 'C2', filePrefix: 'C1' },
  { midi: 39, note: 'Eb2', filePrefix: 'Eb1' },
  { midi: 42, note: 'Gb2', filePrefix: 'Gb1' },
  { midi: 45, note: 'A2', filePrefix: 'A1' },
  { midi: 48, note: 'C3', filePrefix: 'C2' },
  { midi: 51, note: 'Eb3', filePrefix: 'Eb2' },
  { midi: 54, note: 'Gb3', filePrefix: 'Gb2' },
  { midi: 57, note: 'A3', filePrefix: 'A2' },
  { midi: 60, note: 'C4', filePrefix: 'C3' },
];

// 7. Warm Fingerpicked Acoustic Guitar: Karoryfer Shinyguitar Acoustic (CC0 1.0)
const GUITAR_NOTES = [
  { midi: 40, note: 'E2', slug: 'e2' },
  { midi: 42, note: 'Gb2', slug: 'gb2' },
  { midi: 45, note: 'A2', slug: 'a2' },
  { midi: 48, note: 'C3', slug: 'c3' },
  { midi: 51, note: 'Eb3', slug: 'eb3' },
  { midi: 54, note: 'Gb3', slug: 'gb3' },
  { midi: 57, note: 'A3', slug: 'a3' },
  { midi: 60, note: 'C4', slug: 'c4' },
  { midi: 63, note: 'Eb4', slug: 'eb4' },
  { midi: 66, note: 'Gb4', slug: 'gb4' },
  { midi: 69, note: 'A4', slug: 'a4' },
];

// 5. Round-Robin Warm Acoustic Kit Drums (CC-BY 3.0 Pearl Master Studio + CC0 1.0 VCSL)
const DRUM_JOBS = [
  // Tight warm acoustic kit kicks (Pearl Master Studio kick-01 + softly felted round-robin variants)
  {
    kind: 'kick',
    vel: 'med',
    out: 'drums/kick_1.mp3',
    url: `${PEARL_BASE}/kick-01.wav`,
    maxDur: 0.42,
    peakDb: -2.0,
  },
  {
    kind: 'kick',
    vel: 'med',
    out: 'drums/kick_2.mp3',
    url: `${PEARL_BASE}/kick-01.wav`,
    maxDur: 0.4,
    peakDb: -2.6,
    extraAf: 'lowpass=f=680,equalizer=f=95:t=q:w=1.0:g=1.8',
  },
  {
    kind: 'kick',
    vel: 'soft',
    out: 'drums/kick_3.mp3',
    url: `${PEARL_BASE}/kick-01.wav`,
    maxDur: 0.36,
    peakDb: -5.0,
    extraAf: 'lowpass=f=380,equalizer=f=85:t=q:w=1.0:g=1.2',
  },
  // Tight warm acoustic kit snares (Pearl Master Studio snare-01/02/03 — zero orchestral wire buzz!)
  {
    kind: 'snare',
    vel: 'soft',
    out: 'drums/snare_soft_1.mp3',
    url: `${PEARL_BASE}/snare-01.wav`,
    maxDur: 0.34,
    peakDb: -6.2,
    extraAf: 'lowpass=f=2800',
  },
  {
    kind: 'snare',
    vel: 'soft',
    out: 'drums/snare_soft_2.mp3',
    url: `${PEARL_BASE}/snare-03.wav`,
    maxDur: 0.34,
    peakDb: -6.2,
    extraAf: 'lowpass=f=2600',
  },
  {
    kind: 'snare',
    vel: 'med',
    out: 'drums/snare_med_1.mp3',
    url: `${PEARL_BASE}/snare-02.wav`,
    maxDur: 0.38,
    peakDb: -2.5,
    extraAf: 'lowpass=f=5600',
  },
  {
    kind: 'snare',
    vel: 'med',
    out: 'drums/snare_med_2.mp3',
    url: `${PEARL_BASE}/snare-01.wav`,
    maxDur: 0.38,
    peakDb: -2.5,
    extraAf: 'lowpass=f=5200',
  },
  // Cross-stick / Rim (2 real acoustic round-robin hits from VCSL Modern Snare 2)
  {
    kind: 'rim',
    vel: 'med',
    out: 'drums/rim_1.mp3',
    url: `${VCSL_BASE}/Membranophones/Struck%20Membranophones/Snare%20Drum,%20Modern%202/Snare3M_Xstick_v2_rr1_Mid.wav`,
    maxDur: 0.24,
    peakDb: -3.2,
  },
  {
    kind: 'rim',
    vel: 'med',
    out: 'drums/rim_2.mp3',
    url: `${VCSL_BASE}/Membranophones/Struck%20Membranophones/Snare%20Drum,%20Modern%202/Snare3M_Xstick_v2_rr2_Mid.wav`,
    maxDur: 0.24,
    peakDb: -3.2,
  },
  // Closed Hi-Hat (Pearl Master Studio crisp kit hat + VCSL soft round-robin hats)
  {
    kind: 'hatClosed',
    vel: 'soft',
    out: 'drums/hat_closed_soft_1.mp3',
    url: `${VCSL_BASE}/Idiophones/Struck%20Idiophones/Hi-Hat%20Cymbal/HiHat_HitC_v1_rr1_Mid.wav`,
    maxDur: 0.28,
    peakDb: -6.5,
  },
  {
    kind: 'hatClosed',
    vel: 'soft',
    out: 'drums/hat_closed_soft_2.mp3',
    url: `${VCSL_BASE}/Idiophones/Struck%20Idiophones/Hi-Hat%20Cymbal/HiHat_HitC_v1_rr2_Mid.wav`,
    maxDur: 0.28,
    peakDb: -6.5,
  },
  {
    kind: 'hatClosed',
    vel: 'med',
    out: 'drums/hat_closed_med_1.mp3',
    url: `${PEARL_BASE}/hihat-closed.wav`,
    maxDur: 0.32,
    peakDb: -3.8,
  },
  {
    kind: 'hatClosed',
    vel: 'med',
    out: 'drums/hat_closed_med_2.mp3',
    url: `${VCSL_BASE}/Idiophones/Struck%20Idiophones/Hi-Hat%20Cymbal/HiHat_HitC_v2_rr2_Mid.wav`,
    maxDur: 0.32,
    peakDb: -3.8,
  },
  // Open Hi-Hat (Pearl Master Studio + VCSL round-robin)
  {
    kind: 'hatOpen',
    vel: 'med',
    out: 'drums/hat_open_1.mp3',
    url: `${PEARL_BASE}/hihat-open.wav`,
    maxDur: 0.65,
    peakDb: -4.0,
  },
  {
    kind: 'hatOpen',
    vel: 'med',
    out: 'drums/hat_open_2.mp3',
    url: `${VCSL_BASE}/Idiophones/Struck%20Idiophones/Hi-Hat%20Cymbal/HiHat_HitO_rr1_Mid.wav`,
    maxDur: 0.65,
    peakDb: -4.2,
  },
  // Soft Acoustic Shaker (2 real round-robin hits from VCSL Small Shaker)
  {
    kind: 'shaker',
    vel: 'med',
    out: 'drums/shaker_1.mp3',
    url: `${VCSL_BASE}/Idiophones/Struck%20Idiophones/Shaker,%20Small/Mid_ShakerLowFaster_Down_rr1.wav`,
    maxDur: 0.26,
    peakDb: -5.5,
  },
  {
    kind: 'shaker',
    vel: 'med',
    out: 'drums/shaker_2.mp3',
    url: `${VCSL_BASE}/Idiophones/Struck%20Idiophones/Shaker,%20Small/Mid_ShakerLowFaster_Up_rr1.wav`,
    maxDur: 0.26,
    peakDb: -5.5,
  },
];

async function downloadFile(url, localPath) {
  fs.mkdirSync(path.dirname(localPath), { recursive: true });
  if (fs.existsSync(localPath) && fs.statSync(localPath).size > 2000) {
    return;
  }
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} downloading ${url}`);
  }
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length < 1000) {
    throw new Error(`Suspiciously small file (${buf.length}B) for ${url}`);
  }
  fs.writeFileSync(localPath, buf);
}

function measurePeakDb(filePath) {
  const res = spawnSync(
    'ffmpeg',
    ['-i', filePath, '-af', 'volumedetect', '-f', 'null', '-'],
    { encoding: 'utf8' }
  );
  const out = `${res.stderr ?? ''}\n${res.stdout ?? ''}`;
  const m = out.match(/max_volume:\s*([-\d.]+)\s*dB/);
  return m ? Number(m[1]) : -12;
}

function masterToMp3(rawPath, outPath, opts) {
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  const {
    maxDur,
    fadeSec,
    targetPeakDb,
    bitrate = '128k',
    hpHz = 30,
    silThresh = -50,
    extraAf = '',
    channels = 2,
  } = opts;

  // Step 1: Trim leading silence + HPF + optional tone sculpt + cap duration into temp WAV
  const tmpWav = `${rawPath}.trimmed.wav`;
  const fadeStart = Math.max(0.05, maxDur - fadeSec);
  const preFilters = [
    `silenceremove=start_periods=1:start_threshold=${silThresh}dB:start_silence=0.0015`,
    `highpass=f=${hpHz}`,
    ...(extraAf ? [extraAf] : []),
    `atrim=0:${maxDur}`,
    `afade=t=out:st=${fadeStart}:d=${fadeSec}:curve=qsin`,
  ].join(',');

  execFileSync(
    'ffmpeg',
    [
      '-y',
      '-loglevel',
      'error',
      '-i',
      rawPath,
      '-ac',
      String(channels),
      '-ar',
      '44100',
      '-af',
      preFilters,
      tmpWav,
    ],
    { stdio: 'ignore' }
  );

  // Measure actual trimmed duration & peak
  const peakDb = measurePeakDb(tmpWav);
  const gainDb = Math.max(-24, Math.min(28, targetPeakDb - peakDb));

  // Step 2: Apply exact linear peak gain & encode clean 44.1 kHz stereo MP3
  execFileSync(
    'ffmpeg',
    [
      '-y',
      '-loglevel',
      'error',
      '-i',
      tmpWav,
      '-af',
      `volume=${gainDb.toFixed(2)}dB`,
      '-codec:a',
      'libmp3lame',
      '-b:a',
      bitrate,
      outPath,
    ],
    { stdio: 'ignore' }
  );
  fs.unlinkSync(tmpWav);
}

/**
 * Simple fundamental pitch detector (zero-padded FFT on first 0.6s) to verify sample octave.
 */
function detectFundamentalHz(mp3Path) {
  const pcm = execFileSync(
    'ffmpeg',
    ['-loglevel', 'error', '-i', mp3Path, '-ac', '1', '-ar', '16000', '-t', '1.0', '-f', 'f32le', '-'],
    { maxBuffer: 8 * 1024 * 1024 }
  );
  const s = new Float32Array(pcm.buffer, pcm.byteOffset, Math.floor(pcm.byteLength / 4));
  const N = 16384;
  const re = new Float64Array(N);
  const im = new Float64Array(N);
  for (let i = 0; i < Math.min(N, s.length); i++) {
    re[i] = s[i] * 0.5 * (1 - Math.cos((2 * Math.PI * i) / N));
  }
  for (let i = 1, j = 0; i < N; i++) {
    let b = N >> 1;
    for (; j & b; b >>= 1) j ^= b;
    j ^= b;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= N; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    for (let i = 0; i < N; i += len) {
      let cr = 1;
      let ci = 0;
      for (let j = 0; j < len >> 1; j++) {
        const ur = re[i + j];
        const ui = im[i + j];
        const vr = re[i + j + (len >> 1)] * cr - im[i + j + (len >> 1)] * ci;
        const vi = re[i + j + (len >> 1)] * ci + im[i + j + (len >> 1)] * cr;
        re[i + j] = ur + vr;
        im[i + j] = ui + vi;
        re[i + j + (len >> 1)] = ur - vr;
        im[i + j + (len >> 1)] = ui - vi;
        const nr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = nr;
      }
    }
  }
  let bestK = 1;
  let bestP = 0;
  for (let k = 30; k < 3000; k++) {
    const p = re[k] * re[k] + im[k] * im[k];
    if (p > bestP) {
      bestP = p;
      bestK = k;
    }
  }
  return (bestK * 16000) / N;
}

async function runPool(items, concurrency, fn) {
  let idx = 0;
  const workers = Array.from({ length: concurrency }, async () => {
    while (idx < items.length) {
      const item = items[idx++];
      await fn(item);
    }
  });
  await Promise.all(workers);
}

async function main() {
  const onlyArgIdx = process.argv.indexOf('--only');
  const onlySet =
    onlyArgIdx >= 0 && process.argv[onlyArgIdx + 1]
      ? new Set(process.argv[onlyArgIdx + 1].split(',').map((s) => s.trim()))
      : null;
  const shouldBuild = (name) => !onlySet || onlySet.has(name);

  const manifestPath = path.join(OUT_DIR, 'manifest.json');
  const existingManifest =
    onlySet && fs.existsSync(manifestPath)
      ? JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
      : null;

  console.log(
    onlySet
      ? `[Heirloom Kit Builder] Building selected groups: ${[...onlySet].join(', ')}...`
      : '[Heirloom Kit Builder] Cleaning old melodic & drum folders...'
  );
  for (const sub of ['piano', 'rhodes', 'bass', 'shimmer', 'cello', 'guitar', 'drums']) {
    if (!shouldBuild(sub)) continue;
    const dir = path.join(OUT_DIR, sub);
    if (fs.existsSync(dir)) {
      for (const f of fs.readdirSync(dir)) {
        if (f.endsWith('.mp3')) fs.unlinkSync(path.join(dir, f));
      }
    }
  }

  const manifest = existingManifest
    ? {
        version: 2,
        instruments: {
          piano: existingManifest.instruments?.piano ?? [],
          rhodes: existingManifest.instruments?.rhodes ?? [],
          bass: existingManifest.instruments?.bass ?? [],
          shimmer: existingManifest.instruments?.shimmer ?? [],
          cello: existingManifest.instruments?.cello ?? [],
          guitar: existingManifest.instruments?.guitar ?? [],
        },
        drums: {
          kick: existingManifest.drums?.kick ?? [],
          snare: existingManifest.drums?.snare ?? [],
          rim: existingManifest.drums?.rim ?? [],
          hatClosed: existingManifest.drums?.hatClosed ?? [],
          hatOpen: existingManifest.drums?.hatOpen ?? [],
          shaker: existingManifest.drums?.shaker ?? [],
        },
      }
    : {
        version: 2,
        instruments: {
          piano: [],
          rhodes: [],
          bass: [],
          shimmer: [],
          cello: [],
          guitar: [],
        },
        drums: {
          kick: [],
          snare: [],
          rim: [],
          hatClosed: [],
          hatOpen: [],
          shaker: [],
        },
      };

  // --- 1. Piano (Salamander C5 Grand, v3 soft + v8 med) ---
  if (shouldBuild('piano')) {
    manifest.instruments.piano = [];
    const pianoTasks = [];
    for (const n of PIANO_NOTES) {
      pianoTasks.push({
        ...n,
        vel: 'soft',
        url: `${SALAMANDER_BASE}/${n.fileBase}v3.flac`,
        raw: path.join(RAW_DIR, 'piano', `${n.note}_v3.flac`),
        out: path.join(OUT_DIR, 'piano', `${n.note}_soft.mp3`),
        webUrl: `/samples/piano/${n.note}_soft.mp3`,
        targetPeakDb: -9.5,
      });
      pianoTasks.push({
        ...n,
        vel: 'med',
        url: `${SALAMANDER_BASE}/${n.fileBase}v8.flac`,
        raw: path.join(RAW_DIR, 'piano', `${n.note}_v8.flac`),
        out: path.join(OUT_DIR, 'piano', `${n.note}_med.mp3`),
        webUrl: `/samples/piano/${n.note}_med.mp3`,
        targetPeakDb: -5.5,
      });
    }
    console.log(`[1/7] Downloading & mastering ${pianoTasks.length} Salamander Grand Piano samples...`);
    await runPool(pianoTasks, 6, async (t) => {
      await downloadFile(t.url, t.raw);
      masterToMp3(t.raw, t.out, {
        maxDur: 4.8,
        fadeSec: 0.85,
        targetPeakDb: t.targetPeakDb,
        bitrate: '128k',
        hpHz: 28,
        silThresh: -52,
      });
    });
    for (const t of pianoTasks) {
      manifest.instruments.piano.push({
        midi: t.midi,
        note: t.note,
        vel: t.vel,
        url: t.webUrl,
      });
    }
  }

  // --- 2. Wurlitzer EP200 (rhodes slot, real pp + mp with SFZ tuneCents) ---
  if (shouldBuild('rhodes')) {
    manifest.instruments.rhodes = [];
    const wurliTasks = [
      ...WURLITZER_SOFT.map((n) => ({
        ...n,
        vel: 'soft',
        url: `${WURLITZER_BASE}/${n.file}`,
        raw: path.join(RAW_DIR, 'rhodes', n.file),
        out: path.join(OUT_DIR, 'rhodes', `${n.note}_soft.mp3`),
        webUrl: `/samples/rhodes/${n.note}_soft.mp3`,
        targetPeakDb: -9.5,
      })),
      ...WURLITZER_MED.map((n) => ({
        ...n,
        vel: 'med',
        url: `${WURLITZER_BASE}/${n.file}`,
        raw: path.join(RAW_DIR, 'rhodes', n.file),
        out: path.join(OUT_DIR, 'rhodes', `${n.note}_med.mp3`),
        webUrl: `/samples/rhodes/${n.note}_med.mp3`,
        targetPeakDb: -5.5,
      })),
    ];
    console.log(`[2/7] Downloading & mastering ${wurliTasks.length} Wurlitzer EP200 samples...`);
    await runPool(wurliTasks, 6, async (t) => {
      await downloadFile(t.url, t.raw);
      masterToMp3(t.raw, t.out, {
        maxDur: 4.2,
        fadeSec: 0.75,
        targetPeakDb: t.targetPeakDb,
        bitrate: '128k',
        hpHz: 32,
        silThresh: -50,
      });
    });
    for (const t of wurliTasks) {
      manifest.instruments.rhodes.push({
        midi: t.midi,
        note: t.note,
        vel: t.vel,
        tuneCents: t.tuneCents,
        url: t.webUrl,
      });
    }
  }

  // --- 3. Smolken Rubner Acoustic Double Bass Pizzicato (CC0) ---
  if (shouldBuild('bass')) {
    manifest.instruments.bass = [];
    const bassTasks = [];
    for (const n of BASS_NOTES) {
      bassTasks.push({
        ...n,
        vel: 'soft',
        url: `${SMOLKEN_BASE}/pizz_${n.slug}_pa.m4a`,
        raw: path.join(RAW_DIR, 'bass', `pizz_${n.slug}_pa.m4a`),
        out: path.join(OUT_DIR, 'bass', `${n.note}_soft.mp3`),
        webUrl: `/samples/bass/${n.note}_soft.mp3`,
        targetPeakDb: -8.5,
      });
      bassTasks.push({
        ...n,
        vel: 'med',
        url: `${SMOLKEN_BASE}/pizz_${n.slug}_ma.m4a`,
        raw: path.join(RAW_DIR, 'bass', `pizz_${n.slug}_ma.m4a`),
        out: path.join(OUT_DIR, 'bass', `${n.note}_med.mp3`),
        webUrl: `/samples/bass/${n.note}_med.mp3`,
        targetPeakDb: -5.0,
      });
    }
    console.log(`[3/7] Downloading & mastering ${bassTasks.length} Rubner Double Bass samples...`);
    await runPool(bassTasks, 6, async (t) => {
      await downloadFile(t.url, t.raw);
      masterToMp3(t.raw, t.out, {
        maxDur: 3.1,
        fadeSec: 0.55,
        targetPeakDb: t.targetPeakDb,
        bitrate: '128k',
        hpHz: 28,
        silThresh: -48,
      });
    });
    for (const t of bassTasks) {
      manifest.instruments.bass.push({
        midi: t.midi,
        note: t.note,
        vel: t.vel,
        url: t.webUrl,
      });
    }
    const bassD2Hz = detectFundamentalHz(path.join(OUT_DIR, 'bass', 'D2_med.mp3'));
    console.log(`  [Pitch Check] Bass D2_med.mp3 detected ~${bassD2Hz.toFixed(1)} Hz (expected 73.4 Hz)`);
  }

  // --- 4. Versilian VCSL Soft-Mallet Vibraphone (shimmer slot, CC0) ---
  if (shouldBuild('shimmer')) {
    manifest.instruments.shimmer = [];
    const vibeTasks = [];
    for (const n of VIBES_NOTES) {
      vibeTasks.push({
        ...n,
        vel: 'soft',
        url: `${VCSL_BASE}/Idiophones/Struck%20Idiophones/Vibraphone/Soft%20Mallets/${n.fileV1}`,
        raw: path.join(RAW_DIR, 'shimmer', n.fileV1),
        out: path.join(OUT_DIR, 'shimmer', `${n.note}_soft.mp3`),
        webUrl: `/samples/shimmer/${n.note}_soft.mp3`,
        targetPeakDb: -9.5,
      });
      vibeTasks.push({
        ...n,
        vel: 'med',
        url: `${VCSL_BASE}/Idiophones/Struck%20Idiophones/Vibraphone/Soft%20Mallets/${n.fileV2}`,
        raw: path.join(RAW_DIR, 'shimmer', n.fileV2),
        out: path.join(OUT_DIR, 'shimmer', `${n.note}_med.mp3`),
        webUrl: `/samples/shimmer/${n.note}_med.mp3`,
        targetPeakDb: -6.0,
      });
    }
    console.log(`[4/7] Downloading & mastering ${vibeTasks.length} VCSL Soft-Mallet Vibraphone samples...`);
    await runPool(vibeTasks, 6, async (t) => {
      await downloadFile(t.url, t.raw);
      masterToMp3(t.raw, t.out, {
        maxDur: 4.5,
        fadeSec: 0.85,
        targetPeakDb: t.targetPeakDb,
        bitrate: '128k',
        hpHz: 60,
        silThresh: -52,
      });
    });

    const vibeC5Hz = detectFundamentalHz(path.join(OUT_DIR, 'shimmer', 'C5_med.mp3'));
    const expectedC5Hz = 523.25;
    let vibeOctaveShift = 0;
    if (vibeC5Hz > 750 && vibeC5Hz < 1300) {
      vibeOctaveShift = 12;
    } else if (vibeC5Hz > 200 && vibeC5Hz < 340) {
      vibeOctaveShift = -12;
    }
    console.log(
      `  [Pitch Check] Vibraphone C5_med.mp3 detected ~${vibeC5Hz.toFixed(1)} Hz (expected ${expectedC5Hz} Hz -> octave shift ${vibeOctaveShift} semitones)`
    );

    for (const t of vibeTasks) {
      manifest.instruments.shimmer.push({
        midi: t.midi + vibeOctaveShift,
        note: t.note,
        vel: t.vel,
        url: t.webUrl,
      });
    }
  }

  // --- 5. Round-Robin Studio Drums ---
  if (shouldBuild('drums')) {
    manifest.drums = {
      kick: [],
      snare: [],
      rim: [],
      hatClosed: [],
      hatOpen: [],
      shaker: [],
    };
    console.log(`[5/7] Downloading & mastering ${DRUM_JOBS.length} round-robin studio drum hits...`);
    await runPool(DRUM_JOBS, 6, async (d) => {
      const rawPath = path.join(RAW_DIR, d.out.replace('.mp3', '.raw'));
      const outPath = path.join(OUT_DIR, d.out);
      await downloadFile(d.url, rawPath);
      masterToMp3(rawPath, outPath, {
        maxDur: d.maxDur,
        fadeSec: Math.min(0.14, d.maxDur * 0.3),
        targetPeakDb: d.peakDb,
        bitrate: '160k',
        hpHz: d.kind === 'kick' ? 28 : d.kind.startsWith('hat') || d.kind === 'shaker' ? 220 : 65,
        silThresh: -52,
        extraAf: d.extraAf ?? '',
      });
    });
    for (const d of DRUM_JOBS) {
      manifest.drums[d.kind].push({
        url: `/samples/${d.out}`,
        vel: d.vel,
      });
    }
  }

  // --- 6. Intimate Bowed Solo Cello: Karoryfer + Bigcat (CC0 1.0) ---
  if (shouldBuild('cello')) {
    manifest.instruments.cello = [];
    const celloTasks = [];
    for (const n of CELLO_NOTES) {
      celloTasks.push({
        ...n,
        vel: 'soft',
        url: `${CELLO_BASE}/${n.filePrefix}_p_d.wav`,
        raw: path.join(RAW_DIR, 'cello', `${n.filePrefix}_p_d.wav`),
        out: path.join(OUT_DIR, 'cello', `${n.note}_soft.mp3`),
        webUrl: `/samples/cello/${n.note}_soft.mp3`,
        targetPeakDb: -9.5,
      });
      celloTasks.push({
        ...n,
        vel: 'med',
        url: `${CELLO_BASE}/${n.filePrefix}_mp_d.wav`,
        raw: path.join(RAW_DIR, 'cello', `${n.filePrefix}_mp_d.wav`),
        out: path.join(OUT_DIR, 'cello', `${n.note}_med.mp3`),
        webUrl: `/samples/cello/${n.note}_med.mp3`,
        targetPeakDb: -6.5,
      });
    }
    console.log(`[6/7] Downloading & mastering ${celloTasks.length} Karoryfer-Bigcat Bowed Cello sustains (CC0)...`);
    await runPool(celloTasks, 6, async (t) => {
      await downloadFile(t.url, t.raw);
      masterToMp3(t.raw, t.out, {
        maxDur: 4.8,
        fadeSec: 0.9,
        targetPeakDb: t.targetPeakDb,
        bitrate: '96k',
        hpHz: 48,
        silThresh: -54,
        extraAf: 'lowpass=f=3200',
        channels: 1,
      });
    });
    const celloC3Hz = detectFundamentalHz(path.join(OUT_DIR, 'cello', 'C3_med.mp3'));
    console.log(`  [Pitch Check] Cello C3_med.mp3 strongest partial ~${celloC3Hz.toFixed(1)} Hz (scientific C3 = 130.8 Hz / 2nd=261.6 Hz / 3rd=392.4 Hz)`);
    for (const t of celloTasks) {
      manifest.instruments.cello.push({
        midi: t.midi,
        note: t.note,
        vel: t.vel,
        url: t.webUrl,
      });
    }
  }

  // --- 7. Warm Fingerpicked Acoustic Guitar: Karoryfer Shinyguitar Acoustic (CC0 1.0) ---
  if (shouldBuild('guitar')) {
    manifest.instruments.guitar = [];
    const guitarTasks = [];
    for (const n of GUITAR_NOTES) {
      guitarTasks.push({
        ...n,
        vel: 'soft',
        url: `${GUITAR_BASE}/${n.slug}_vl1_rr1_1.wav`,
        raw: path.join(RAW_DIR, 'guitar', `${n.slug}_vl1_rr1_1.wav`),
        out: path.join(OUT_DIR, 'guitar', `${n.note}_soft.mp3`),
        webUrl: `/samples/guitar/${n.note}_soft.mp3`,
        targetPeakDb: -9.5,
      });
      guitarTasks.push({
        ...n,
        vel: 'med',
        url: `${GUITAR_BASE}/${n.slug}_vl2_rr1_1.wav`,
        raw: path.join(RAW_DIR, 'guitar', `${n.slug}_vl2_rr1_1.wav`),
        out: path.join(OUT_DIR, 'guitar', `${n.note}_med.mp3`),
        webUrl: `/samples/guitar/${n.note}_med.mp3`,
        targetPeakDb: -6.0,
      });
    }
    console.log(`[7/7] Downloading & mastering ${guitarTasks.length} Karoryfer Acoustic Guitar samples (CC0)...`);
    await runPool(guitarTasks, 6, async (t) => {
      await downloadFile(t.url, t.raw);
      masterToMp3(t.raw, t.out, {
        maxDur: 3.8,
        fadeSec: 0.72,
        targetPeakDb: t.targetPeakDb,
        bitrate: '96k',
        hpHz: 62,
        silThresh: -52,
        extraAf: 'lowpass=f=4800',
        channels: 1,
      });
    });
    const guitarC4Hz = detectFundamentalHz(path.join(OUT_DIR, 'guitar', 'C4_med.mp3'));
    console.log(`  [Pitch Check] Guitar C4_med.mp3 detected ~${guitarC4Hz.toFixed(1)} Hz (expected 261.6 Hz)`);
    for (const t of guitarTasks) {
      manifest.instruments.guitar.push({
        midi: t.midi,
        note: t.note,
        vel: t.vel,
        url: t.webUrl,
      });
    }
  }

  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
  console.log('\n[Heirloom Kit Builder] Done! Wrote public/samples/manifest.json (v2).');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
