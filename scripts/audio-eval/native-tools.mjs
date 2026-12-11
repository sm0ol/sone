import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const SAMPLES_DIR = path.join(ROOT, 'public/samples');
const CACHE_DIR = fs.mkdtempSync(path.join(tmpdir(), 'sone-eval-'));
process.on('exit', () => fs.rmSync(CACHE_DIR, { recursive: true, force: true }));

const BIN_PATH = path.join(CACHE_DIR, 'sone-render');
const PACK_PATH = path.join(CACHE_DIR, 'samples.sonepack');

function compileNativeRenderer() {
  const dspSrc = path.join(ROOT, 'shared/SoneAudio/Sources/SoneDSP/src/sone_engine.cpp');
  const cliSrc = path.join(__dirname, 'sone_render.cpp');
  const incA = path.join(ROOT, 'shared/SoneAudio/Sources/SoneDSP/include');
  const incB = path.join(ROOT, 'shared/SoneAudio/Sources/SoneDSP/src');
  console.log('[1/3] Compiling native sone-render CLI (Clang C++20 -O3)...');
  execFileSync(
    'clang++',
    [
      '-std=c++20',
      '-O3',
      '-fno-exceptions',
      '-fno-rtti',
      '-ffp-contract=off',
      `-I${incA}`,
      `-I${incB}`,
      cliSrc,
      dspSrc,
      '-o',
      BIN_PATH,
    ],
    { stdio: 'inherit' },
  );
}

function decodeMp3ToFloat(mp3Path, channels) {
  const raw = execFileSync(
    'ffmpeg',
    [
      '-v', 'error',
      '-i', mp3Path,
      '-f', 'f32le',
      '-acodec', 'pcm_f32le',
      '-ac', String(channels),
      '-ar', '44100',
      'pipe:1',
    ],
    { maxBuffer: 64 * 1024 * 1024 },
  );
  if (!raw.byteLength) throw new Error('Empty sample ' + mp3);
  return new Float32Array(raw.buffer, raw.byteOffset, raw.byteLength / 4);
}

function buildSamplePack() {
  console.log('[2/3] Decoding bundled MP3 samples into native PCM pack...');
  const manifest = JSON.parse(fs.readFileSync(path.join(SAMPLES_DIR, 'manifest.json'), 'utf8'));
  const bankMap = { piano: 0, rhodes: 1, bass: 2, shimmer: 3, cello: 4, guitar: 5 };
  const drumMap = { kick: 0, snare: 1, rim: 2, hatClosed: 3, hatOpen: 4, shaker: 5 };
  const atmosMap = { rain: 3, vinyl: 4, fire: 5, wind: 6, waves: 7, thunder: 8 };

  const entries = [];
  for (const [bankName, list] of Object.entries(manifest.instruments ?? {})) {
    const bank = bankMap[bankName];
    if (bank === undefined) continue;
    const stereo = bankName === 'piano' || bankName === 'rhodes';
    for (const item of list) {
      const mp3 = path.join(SAMPLES_DIR, item.url.replace(/^\/samples\//, ''));
      if (!fs.existsSync(mp3)) throw new Error("Missing sample " + mp3);
      if (stereo) {
        const inter = decodeMp3ToFloat(mp3, 2);
        const frames = Math.floor(inter.length / 2);
        const left = new Float32Array(frames);
        const right = new Float32Array(frames);
        for (let i = 0; i < frames; i++) { left[i] = inter[i * 2]; right[i] = inter[i * 2 + 1]; }
        entries.push({
          bank,
          midi: item.midi,
          vel: item.vel === 'soft' ? 0 : 1,
          tuneCents: item.tuneCents ?? 0,
          sr: 44100,
          ch: 2,
          left,
          right,
        });
      } else {
        const mono = decodeMp3ToFloat(mp3, 1);
        entries.push({
          bank,
          midi: item.midi,
          vel: item.vel === 'soft' ? 0 : 1,
          tuneCents: item.tuneCents ?? 0,
          sr: 44100,
          ch: 1,
          left: mono,
          right: null,
        });
      }
    }
  }
  for (const [drumName, list] of Object.entries(manifest.drums ?? {})) {
    const kind = drumMap[drumName];
    if (kind === undefined || !Array.isArray(list)) continue;
    for (const item of list) {
      const mp3 = path.join(SAMPLES_DIR, item.url.replace(/^\/samples\//, ''));
      if (!fs.existsSync(mp3)) throw new Error("Missing sample " + mp3);
      const inter = decodeMp3ToFloat(mp3, 2);
      const frames = Math.floor(inter.length / 2);
      const left = new Float32Array(frames);
      const right = new Float32Array(frames);
      for (let i = 0; i < frames; i++) { left[i] = inter[i * 2]; right[i] = inter[i * 2 + 1]; }
      entries.push({
        bank: 6,
        midi: kind,
        vel: item.vel === 'soft' ? 0 : 1,
        tuneCents: 0,
        sr: 44100,
        ch: 2,
        left,
        right,
      });
    }
  }
  for (const [name, idx] of Object.entries(atmosMap)) {
    const mp3 = path.join(SAMPLES_DIR, 'atmosphere', `${name}.mp3`);
    if (!fs.existsSync(mp3)) throw new Error("Missing sample " + mp3);
    const inter = decodeMp3ToFloat(mp3, 2);
    const frames = inter.length >> 1;
    const left = new Float32Array(frames);
    const right = new Float32Array(frames);
    for (let i = 0; i < frames; i++) {
      left[i] = inter[i * 2];
      right[i] = inter[i * 2 + 1];
    }
    entries.push({
      bank: 7,
      midi: idx,
      vel: 1,
      tuneCents: 0,
      sr: 44100,
      ch: 2,
      left,
      right,
    });
  }

  const chunks = [];
  const hdr = Buffer.alloc(8);
  hdr.writeUInt32LE(0x534f4e50, 0);
  hdr.writeUInt32LE(entries.length, 4);
  chunks.push(hdr);
  for (const e of entries) {
    const h = Buffer.alloc(28);
    h.writeInt32LE(e.bank, 0);
    h.writeInt32LE(e.midi, 4);
    h.writeInt32LE(e.vel, 8);
    h.writeFloatLE(e.tuneCents, 12);
    h.writeFloatLE(e.sr, 16);
    h.writeInt32LE(e.ch, 20);
    h.writeUInt32LE(e.left.length, 24);
    chunks.push(h);
    chunks.push(Buffer.from(e.left.buffer, e.left.byteOffset, e.left.byteLength));
    if (e.ch >= 2 && e.right) {
      chunks.push(Buffer.from(e.right.buffer, e.right.byteOffset, e.right.byteLength));
    }
  }
  fs.writeFileSync(PACK_PATH, Buffer.concat(chunks));
  console.log(`  Packed ${entries.length} real samples (${(fs.statSync(PACK_PATH).size / 1e6).toFixed(1)} MB)`);
}

export function prepareRenderer({ samples = true } = {}) {
  compileNativeRenderer();
  if (samples) buildSamplePack();
  return { BIN_PATH, PACK_PATH, TMP_DIR: CACHE_DIR };
}
