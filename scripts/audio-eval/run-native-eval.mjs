#!/usr/bin/env node
// Evaluate the bundled samples and all seven ensembles with the native engine.
// FFmpeg measures integrated LUFS. The local analyzer checks peaks and spectrum.
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { randomInt } from 'node:crypto';
import { prepareRenderer } from './native-tools.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const OUT_DIR = path.join(__dirname, 'out/native-v1');
fs.mkdirSync(OUT_DIR, { recursive: true });

function parseWav(wavPath) {
  const buf = fs.readFileSync(wavPath);
  const sr = buf.readUInt32LE(24);
  const ch = buf.readUInt16LE(22);
  const frames = Math.floor((buf.length - 44) / (ch * 2));
  const left = new Float32Array(frames);
  const right = new Float32Array(frames);
  let off = 44;
  for (let i = 0; i < frames; i++) {
    left[i] = buf.readInt16LE(off) / 32768;
    right[i] = buf.readInt16LE(off + 2) / 32768;
    off += 4;
  }
  return { sr, left, right, frames };
}

function fftInPlace(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wLenRe = Math.cos(ang);
    const wLenIm = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let wRe = 1, wIm = 0;
      for (let j = 0; j < len >> 1; j++) {
        const uRe = re[i + j], uIm = im[i + j];
        const vRe = re[i + j + (len >> 1)] * wRe - im[i + j + (len >> 1)] * wIm;
        const vIm = re[i + j + (len >> 1)] * wIm + im[i + j + (len >> 1)] * wRe;
        re[i + j] = uRe + vRe; im[i + j] = uIm + vIm;
        re[i + j + (len >> 1)] = uRe - vRe; im[i + j + (len >> 1)] = uIm - vIm;
        const nRe = wRe * wLenRe - wIm * wLenIm;
        wIm = wRe * wLenIm + wIm * wLenRe;
        wRe = nRe;
      }
    }
  }
}

function toDb(p) { return 10 * Math.log10(Math.max(1e-14, p)); }

function analyzeWav(wavPath, targetAmHz = null) {
  const { sr, left, right, frames } = parseWav(wavPath);
  const start = Math.min(Math.floor(sr * 2.0), Math.floor(frames * 0.15));
  const len = frames - start;

  // 1. RMS, 4x Hermite True Peak, Crest, IACC
  let sumL = 0, sumR = 0, cross = 0, truePeak = 0;
  for (let i = start + 2; i < frames - 2; i++) {
    const l = left[i], r = right[i];
    sumL += l * l; sumR += r * r; cross += l * r;
    for (const ch of [left, right]) {
      const a = ch[i - 1], b = ch[i], c = ch[i + 1], d = ch[i + 2];
      truePeak = Math.max(truePeak, Math.abs(b));
      for (let k = 1; k < 4; k++) {
        const t = k * 0.25;
        const v = b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)));
        truePeak = Math.max(truePeak, Math.abs(v));
      }
    }
  }
  const rmsDb = toDb((sumL + sumR) / (2 * Math.max(1, len - 4)));
  const truePeakDbtp = 20 * Math.log10(Math.max(1e-7, truePeak));
  const crestDb = truePeakDbtp - rmsDb;
  const iacc = cross / Math.max(1e-12, Math.sqrt(sumL * sumR));

  // 2. 100ms short-term jump
  const win100 = Math.floor(sr * 0.1);
  const fDb = [];
  for (let i = start; i + win100 <= frames; i += win100) {
    let s = 0;
    for (let j = 0; j < win100; j++) { const m = 0.5 * (left[i + j] + right[i + j]); s += m * m; }
    fDb.push(toDb(s / win100));
  }
  let maxJumpDb = 0;
  for (let i = 1; i < fDb.length; i++) maxJumpDb = Math.max(maxJumpDb, fDb[i] - fDb[i - 1]);

  // 3. Welch PSD (4096-pt) -> Spectral tilt & 2-5 kHz fatigue index
  const fftN = 4096, hop = 2048;
  const hann = new Float64Array(fftN);
  for (let i = 0; i < fftN; i++) hann[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / fftN));
  const psd = new Float64Array(fftN / 2);
  const re = new Float64Array(fftN), im = new Float64Array(fftN);
  let cnt = 0;
  for (let pos = start; pos + fftN <= frames; pos += hop) {
    for (const ch of [left, right]) {
      for (let i = 0; i < fftN; i++) { re[i] = ch[pos + i] * hann[i]; im[i] = 0; }
      fftInPlace(re, im);
      for (let k = 0; k < fftN / 2; k++) psd[k] += re[k] * re[k] + im[k] * im[k];
      cnt++;
    }
  }
  for (let k = 0; k < psd.length; k++) psd[k] /= Math.max(1, cnt);
  const binHz = sr / fftN;
  const bandPow = (lo, hi) => {
    const k0 = Math.max(1, Math.floor(lo / binHz));
    const k1 = Math.min(psd.length - 1, Math.ceil(hi / binHz));
    let s = 0; for (let k = k0; k <= k1; k++) s += psd[k]; return s;
  };
  const octs = [125, 250, 500, 1000, 2000, 4000, 8000].map((fc) => [
    Math.log2(fc / 125),
    toDb(bandPow(fc / Math.SQRT2, fc * Math.SQRT2)),
  ]);
  const mx = octs.reduce((a, p) => a + p[0], 0) / octs.length;
  const my = octs.reduce((a, p) => a + p[1], 0) / octs.length;
  let num = 0, den = 0;
  for (const [x, y] of octs) { num += (x - mx) * (y - my); den += (x - mx) * (x - mx); }
  const tiltDbPerOct = num / Math.max(1e-9, den);
  const fatigueDb = toDb(bandPow(2000, 5000) / Math.max(1e-14, bandPow(200, 800)));

  // 4. Envelope & Waveform Autocorrelation (3s .. 36s lags)
  const envStep = Math.floor(sr * 0.05);
  const envLen = Math.floor(len / envStep);
  const env = new Float64Array(envLen);
  for (let f = 0; f < envLen; f++) {
    let s = 0; const b = start + f * envStep;
    for (let j = 0; j < envStep; j++) { const m = 0.5 * (left[b + j] + right[b + j]); s += m * m; }
    env[f] = Math.sqrt(s / envStep);
  }
  const eMean = env.reduce((a, b) => a + b, 0) / Math.max(1, envLen);
  for (let f = 0; f < envLen; f++) env[f] -= eMean;
  let maxEnvCorr = 0, maxEnvLag = 0;
  const minLagF = Math.floor(3.0 / 0.05);
  const maxLagF = Math.min(Math.floor(36.0 / 0.05), Math.floor(envLen * 0.55));
  for (let lag = minLagF; lag <= maxLagF; lag++) {
    let dot = 0, ea = 0, eb = 0;
    for (let i = 0; i < envLen - lag; i++) {
      dot += env[i] * env[i + lag]; ea += env[i] * env[i]; eb += env[i + lag] * env[i + lag];
    }
    const c = dot / Math.max(1e-12, Math.sqrt(ea * eb));
    if (c > maxEnvCorr) { maxEnvCorr = c; maxEnvLag = lag * 0.05; }
  }

  const dec = Math.max(1, Math.round(sr / 4096));
  const dsRate = sr / dec;
  const dsLen = Math.floor(len / dec);
  let acN = 1; while (acN < dsLen * 2) acN <<= 1;
  const acRe = new Float64Array(acN), acIm = new Float64Array(acN);
  for (let i = 0; i < dsLen; i++) acRe[i] = left[start + i * dec];
  fftInPlace(acRe, acIm);
  for (let i = 0; i < acN; i++) { acRe[i] = acRe[i] * acRe[i] + acIm[i] * acIm[i]; acIm[i] = 0; }
  fftInPlace(acRe, acIm);
  const r0 = acRe[0] / acN;
  let maxWaveCorr = 0, maxWaveLag = 0;
  const minWL = Math.floor(3.0 * dsRate), maxWL = Math.min(Math.floor(36.0 * dsRate), Math.floor(dsLen * 0.55));
  for (let lag = minWL; lag <= maxWL; lag++) {
    const v = (acRe[lag] / acN) / Math.max(1e-12, r0 * ((dsLen - lag) / dsLen));
    if (v > maxWaveCorr) { maxWaveCorr = v; maxWaveLag = lag / dsRate; }
  }

  // 5. Optional Neural AM Envelope SNR (1.2-5.5 kHz)
  let amSnrDb = null;
  if (targetAmHz) {
    const sFft = 512, sHop = 256;
    const sHann = new Float64Array(sFft);
    for (let i = 0; i < sFft; i++) sHann[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / sFft));
    const sRe = new Float64Array(sFft), sIm = new Float64Array(sFft);
    const sBin = sr / sFft;
    const kLo = Math.floor(1200 / sBin), kHi = Math.ceil(5500 / sBin);
    const nF = Math.floor((len - sFft) / sHop);
    const amEnv = new Float64Array(nF);
    for (let f = 0; f < nF; f++) {
      const b = start + f * sHop;
      for (let i = 0; i < sFft; i++) { sRe[i] = 0.5 * (left[b + i] + right[b + i]) * sHann[i]; sIm[i] = 0; }
      fftInPlace(sRe, sIm);
      let s = 0; for (let k = kLo; k <= kHi; k++) s += sRe[k] * sRe[k] + sIm[k] * sIm[k];
      amEnv[f] = Math.sqrt(s);
    }
    let eN = 256; while (eN * 2 <= nF && eN < 8192) eN <<= 1;
    const eRe = new Float64Array(eN), eIm = new Float64Array(eN);
    let m = 0; for (let i = 0; i < eN; i++) m += amEnv[i]; m /= eN;
    for (let i = 0; i < eN; i++) eRe[i] = (amEnv[i] - m) * 0.5 * (1 - Math.cos((2 * Math.PI * i) / eN));
    fftInPlace(eRe, eIm);
    const envRate = sr / sHop;
    const eBin = envRate / eN;
    const kT = Math.round(targetAmHz / eBin);
    let sig = 0, bg = 0, bgN = 0;
    for (let k = Math.max(2, kT - 2); k <= Math.min(eN / 2 - 1, kT + 2); k++) {
      sig = Math.max(sig, eRe[k] * eRe[k] + eIm[k] * eIm[k]);
    }
    for (let k = Math.max(2, Math.floor(3 / eBin)); k <= Math.min(eN / 2 - 1, Math.ceil(32 / eBin)); k++) {
      if (Math.abs(k - kT) <= 3) continue;
      bg += eRe[k] * eRe[k] + eIm[k] * eIm[k]; bgN++;
    }
    amSnrDb = toDb(sig / Math.max(1e-14, bg / Math.max(1, bgN)));
  }

  return {
    rmsDb: Number(rmsDb.toFixed(2)),
    truePeakDbtp: Number(truePeakDbtp.toFixed(2)),
    crestDb: Number(crestDb.toFixed(2)),
    maxJumpDb: Number(maxJumpDb.toFixed(2)),
    iacc: Number(iacc.toFixed(3)),
    tiltDbPerOct: Number(tiltDbPerOct.toFixed(2)),
    fatigueDb: Number(fatigueDb.toFixed(2)),
    maxWaveCorr: Number(maxWaveCorr.toFixed(3)),
    maxWaveLag: Number(maxWaveLag.toFixed(2)),
    maxEnvCorr: Number(maxEnvCorr.toFixed(3)),
    maxEnvLag: Number(maxEnvLag.toFixed(2)),
    amSnrDb: amSnrDb !== null ? Number(amSnrDb.toFixed(2)) : null,
  };
}

const { BIN_PATH, PACK_PATH } = prepareRenderer();

const SCENARIOS = [
  { id: 'pure-brown', dur: 48, seed: 101 },
  { id: 'pure-rain-fire', dur: 66, seed: 102 },
  { id: 'pure-waves-wind', dur: 66, seed: 103 },
  { id: 'pure-thunder-bowl', dur: 66, seed: 104 },
  { id: 'drift-ambient', dur: 60, seed: 201, amHz: 6 },
  { id: 'steady-hybrid', dur: 60, seed: 202, amHz: 14 },
  { id: 'pulse-lofi', dur: 60, seed: 203, amHz: 18 },
  { id: 'lucid-gamma', dur: 60, seed: 204, amHz: 20 },
  { id: 'ensemble-tide', dur: 48, seed: 301 },
  { id: 'ensemble-felt', dur: 48, seed: 302 },
  { id: 'ensemble-hearth', dur: 48, seed: 303 },
  { id: 'ensemble-lattice', dur: 48, seed: 304 },
  { id: 'ensemble-ember', dur: 48, seed: 305 },
  { id: 'ensemble-halo', dur: 48, seed: 306 },
  { id: 'ensemble-nocturne', dur: 48, seed: 307 },
];

console.log('\n[3/3] Rendering & evaluating all 15 native C++20 scenarios with real samples...\n');
const randomize = process.argv.includes('--random');
const results = [];
for (const s of SCENARIOS) {
  const seed = randomize ? randomInt(1, 2 ** 32) : s.seed;
  if (randomize) console.log('Rendering', s.id, 'with seed', seed);
  const wav = path.join(OUT_DIR, `${s.id}.wav`);
  const raw = execFileSync(BIN_PATH, [
    '--scenario', s.id,
    '--duration', String(s.dur),
    '--rate', '44100',
    '--seed', String(seed),
    '--route', 'headphones',
    '--samples-pack', PACK_PATH,
    '--out', wav,
  ], { encoding: 'utf8' });
  const meta = JSON.parse(raw.trim());
  const metrics = analyzeWav(wav, s.amHz ?? null);
  const loudness = spawnSync('ffmpeg', [
    '-hide_banner', '-nostats', '-i', wav, '-af', 'ebur128=framelog=verbose',
    '-f', 'null', '-',
  ], { encoding: 'utf8' });
  if (loudness.status !== 0) throw new Error(loudness.stderr || 'FFmpeg failed');
  const lufs = Number(loudness.stderr.match(/I:\s+(-?[\d.]+) LUFS/)?.[1]);
  results.push({ ...meta, seed, ...metrics, lufs });
  // Broad regression limits catch broken signal paths without requiring identical mixes.
  if (!(meta.faultCount === 0 && lufs > -55 && lufs < -7 && metrics.truePeakDbtp < 0 &&
        metrics.tiltDbPerOct > (s.id === 'pure-thunder-bowl' ? -22 : -16) && metrics.tiltDbPerOct < 3)) {
    throw new Error('Audio regression ' + JSON.stringify(results.at(-1)));
  }
  const amStr = metrics.amSnrDb !== null ? ` AM_SNR=${metrics.amSnrDb}dB` : '';
  console.log(
    `  ${s.id.padEnd(18)} | seed=${seed} | LUFS=${lufs} | CPU=${meta.realtimePct.toFixed(2)}% | RMS=${metrics.rmsDb}dB | TP=${metrics.truePeakDbtp}dBTP | Crest=${metrics.crestDb}dB | Jump=${metrics.maxJumpDb}dB | Tilt=${metrics.tiltDbPerOct} | Fat=${metrics.fatigueDb}dB | WaveLoop=${metrics.maxWaveCorr}@${metrics.maxWaveLag}s | EnvLoop=${metrics.maxEnvCorr}@${metrics.maxEnvLag}s${amStr} | ${meta.keyLabel} (${meta.macroPhase})`
  );
}

fs.writeFileSync(path.join(OUT_DIR, 'metrics.json'), JSON.stringify(results, null, 2));
console.log(`\nSaved WAV renders and metrics -> ${OUT_DIR}`);
