#!/usr/bin/env node
/**
 * Sone Core Verification Suite:
 * 1. WASM vs Native Arm64 parity (same seed & config -> near-bit-identical audio!)
 * 2. Binaural L/R isolation & exact beat frequency verification
 * 3. 6-Hour progressive anti-fatigue spectral warming verification
 * 4. Speaker-safe phone route sub-bass protection verification
 * 5. 10-Minute (600s) continuous long-form musical & stability test
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const WASM_PATH = path.join(ROOT, 'public/audio/sone-dsp.wasm');
const BIN_PATH = '/tmp/sone-native-eval/sone-render';
const PACK_PATH = '/tmp/sone-native-eval/samples.sonepack';
const TMP_DIR = '/tmp/sone-verify';
fs.mkdirSync(TMP_DIR, { recursive: true });

function parseWav(wavPath) {
  const buf = fs.readFileSync(wavPath);
  const sr = buf.readUInt32LE(24);
  const frames = Math.floor((buf.length - 44) / 4);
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
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wLenRe = Math.cos(ang), wLenIm = Math.sin(ang);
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

function bandEnergyDb(left, right, sr, loHz, hiHz) {
  const fftN = 4096, hop = 2048;
  const re = new Float64Array(fftN), im = new Float64Array(fftN);
  const hann = new Float64Array(fftN);
  for (let i = 0; i < fftN; i++) hann[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / fftN));
  const start = Math.floor(sr * 2.0);
  const binHz = sr / fftN;
  const k0 = Math.max(1, Math.floor(loHz / binHz));
  const k1 = Math.min(fftN / 2 - 1, Math.ceil(hiHz / binHz));
  let sum = 0, cnt = 0;
  for (let pos = start; pos + fftN <= left.length; pos += hop) {
    for (const ch of [left, right]) {
      for (let i = 0; i < fftN; i++) { re[i] = ch[pos + i] * hann[i]; im[i] = 0; }
      fftInPlace(re, im);
      for (let k = k0; k <= k1; k++) sum += re[k] * re[k] + im[k] * im[k];
      cnt++;
    }
  }
  return 10 * Math.log10(Math.max(1e-14, sum / Math.max(1, cnt)));
}

let failures = 0;
function assertPass(name, ok, detail) {
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${name}: ${detail}`);
  if (!ok) failures++;
}

console.log('\n=== Sone Shared C++20 DSP Core Verification Suite ===\n');

// 1. WASM vs Native Arm64 Parity
{
  const seed = 77777;
  const sr = 44100;
  const frames = sr * 4; // 4s
  const wavPath = path.join(TMP_DIR, 'parity_native.wav');
  execFileSync(BIN_PATH, [
    '--scenario', 'steady-hybrid',
    '--duration', '4',
    '--rate', String(sr),
    '--seed', String(seed),
    '--route', 'headphones',
    '--out', wavPath,
  ]);
  const native = parseWav(wavPath);

  const wasmBytes = fs.readFileSync(WASM_PATH);
  const { instance } = await WebAssembly.instantiate(wasmBytes, {});
  const ex = instance.exports;
  const st = ex.wasm_init(sr, seed, 0);
  assertPass('WASM init (0 imports)', st === 0, `status=${st}, size=${(wasmBytes.length / 1024).toFixed(1)} KiB`);

  const cfg = new Float32Array(ex.memory.buffer, ex.wasm_packed_config_ptr(), 71);
  cfg.fill(0);
  cfg[0] = 2; // FOCUS
  cfg[1] = 1; // is_playing
  cfg[2] = 0.78; cfg[3] = 1.0; cfg[4] = 0.0; cfg[5] = 1; // HEADPHONES
  cfg[6] = 2; // GOLDEN
  cfg[7] = 0; // session_age
  cfg[8] = 2; cfg[9] = 0.55; cfg[10] = 0.72; cfg[11] = 74; cfg[12] = 0.58;
  cfg[15] = 1; cfg[18] = 1; // drums + melody
  cfg[22] = 1; cfg[23] = 14; cfg[24] = 196; cfg[25] = 1; cfg[26] = 0; cfg[27] = 0; cfg[28] = 0.28;
  cfg[29] = 1; cfg[30] = 14; cfg[31] = 0.42; cfg[32] = 1; cfg[33] = 0;
  cfg[36] = 0.14; cfg[37] = 0.06; cfg[39] = 0.14;
  cfg[46] = 0.5; cfg[47] = 0.5;
  for (let i = 0; i < 10; i++) { cfg[49 + i] = -1; cfg[59 + i] = -1; }
  cfg[69] = 0; cfg[70] = 0;
  ex.wasm_commit_packed_config();

  const outL = new Float32Array(ex.memory.buffer, ex.wasm_out_left_ptr(), 1024);
  const outR = new Float32Array(ex.memory.buffer, ex.wasm_out_right_ptr(), 1024);
  const wL = new Float32Array(frames), wR = new Float32Array(frames);
  const t0 = performance.now();
  for (let pos = 0; pos < frames; pos += 128) {
    const n = Math.min(128, frames - pos);
    ex.wasm_render(n, 0);
    wL.set(outL.subarray(0, n), pos);
    wR.set(outR.subarray(0, n), pos);
  }
  const wasmMs = performance.now() - t0;

  let maxDiff = 0, rmsDiffSq = 0;
  for (let i = 0; i < frames; i++) {
    const dl = Math.abs(wL[i] - native.left[i]);
    const dr = Math.abs(wR[i] - native.right[i]);
    maxDiff = Math.max(maxDiff, dl, dr);
    rmsDiffSq += dl * dl + dr * dr;
  }
  const rmsDiff = Math.sqrt(rmsDiffSq / (2 * frames));
  // 16-bit WAV quantization step is 1/32768 ~= 3.05e-5; expect rmsDiff < 5e-4!
  assertPass(
    'WASM vs Native Arm64 deterministic parity',
    maxDiff < 5e-4 && rmsDiff < 1e-4,
    `maxDiff=${maxDiff.toExponential(2)}, rmsDiff=${rmsDiff.toExponential(2)}, wasmCPU=${((wasmMs / 4000) * 100).toFixed(2)}%`
  );
}

// 2. Binaural Isolation & Exact Beat Frequency
{
  const wavPath = path.join(TMP_DIR, 'binaural_iso.wav');
  execFileSync(BIN_PATH, [
    '--scenario', 'binaural-iso-check',
    '--duration', '6',
    '--rate', '44100',
    '--seed', '1',
    '--route', 'headphones',
    '--out', wavPath,
  ]);
  const { sr, left, right } = parseWav(wavPath);
  const fftN = 32768;
  const start = Math.floor(sr * 2.5);
  const binHz = sr / fftN;
  const spec = (arr) => {
    const re = new Float64Array(fftN), im = new Float64Array(fftN);
    for (let i = 0; i < fftN; i++) {
      re[i] = arr[start + i] * 0.5 * (1 - Math.cos((2 * Math.PI * i) / fftN));
    }
    fftInPlace(re, im);
    const p = new Float64Array(fftN / 2);
    for (let k = 0; k < fftN / 2; k++) p[k] = re[k] * re[k] + im[k] * im[k];
    return p;
  };
  const pL = spec(left), pR = spec(right);
  const peakHz = (p) => {
    let bestK = 1, bestV = 0;
    for (let k = Math.floor(50 / binHz); k <= Math.ceil(500 / binHz); k++) {
      if (p[k] > bestV) { bestV = p[k]; bestK = k; }
    }
    // Parabolic log-magnitude peak interpolation (sub-0.02 Hz accuracy)
    const a = Math.log(Math.max(1e-24, p[bestK - 1]));
    const b = Math.log(Math.max(1e-24, p[bestK]));
    const c = Math.log(Math.max(1e-24, p[bestK + 1]));
    const delta = 0.5 * (a - c) / (a - 2 * b + c);
    return { hz: (bestK + delta) * binHz, k: bestK, power: bestV };
  };
  const pkL = peakHz(pL), pkR = peakHz(pR);
  const beatErr = Math.abs((pkR.hz - pkL.hz) - 14.0);
  const sepL = 10 * Math.log10(pkL.power / Math.max(1e-18, pL[pkR.k]));
  const sepR = 10 * Math.log10(pkR.power / Math.max(1e-18, pR[pkL.k]));
  const minSep = Math.min(sepL, sepR);
  assertPass(
    'Binaural pure-tone beat accuracy & L/R isolation',
    beatErr < 0.05 && minSep > 68,
    `L=${pkL.hz.toFixed(2)}Hz, R=${pkR.hz.toFixed(2)}Hz, beat=${(pkR.hz - pkL.hz).toFixed(3)}Hz (err=${beatErr.toFixed(4)}Hz), isolation=${minSep.toFixed(1)} dB (16-bit WAV floor)`
  );
}

// 3. 6-Hour Anti-Fatigue Spectral Warming Guard
{
  const w0 = path.join(TMP_DIR, 'age_0h.wav');
  const w6 = path.join(TMP_DIR, 'age_6h.wav');
  execFileSync(BIN_PATH, ['--scenario', 'pure-brown', '--duration', '12', '--rate', '44100', '--seed', '55', '--hours', '0', '--out', w0]);
  execFileSync(BIN_PATH, ['--scenario', 'pure-brown', '--duration', '12', '--rate', '44100', '--seed', '55', '--hours', '6', '--out', w6]);
  const a0 = parseWav(w0), a6 = parseWav(w6);
  const hi0 = bandEnergyDb(a0.left, a0.right, a0.sr, 2500, 5500);
  const hi6 = bandEnergyDb(a6.left, a6.right, a6.sr, 2500, 5500);
  const delta = hi6 - hi0;
  assertPass(
    '6-Hour multi-hour fatigue warming curve',
    delta < -1.5 && delta > -3.8,
    `2.5-5.5 kHz delta at hour 6 = ${delta.toFixed(2)} dB (expected ~ -2.3 dB)`
  );
}

// 4. Phone Speaker Sub-Bass Excursion Shield
{
  const wHp = path.join(TMP_DIR, 'route_hp.wav');
  const wPh = path.join(TMP_DIR, 'route_phone.wav');
  execFileSync(BIN_PATH, ['--scenario', 'pure-brown', '--duration', '12', '--rate', '44100', '--seed', '77', '--route', 'headphones', '--out', wHp]);
  execFileSync(BIN_PATH, ['--scenario', 'pure-brown', '--duration', '12', '--rate', '44100', '--seed', '77', '--route', 'phone', '--out', wPh]);
  const hp = parseWav(wHp), ph = parseWav(wPh);
  const subHp = bandEnergyDb(hp.left, hp.right, hp.sr, 25, 90);
  const subPh = bandEnergyDb(ph.left, ph.right, ph.sr, 25, 90);
  const cut = subPh - subHp;
  assertPass(
    'Phone route sub-bass excursion shield (25-90 Hz)',
    cut < -18,
    `phone vs headphones 25-90 Hz = ${cut.toFixed(1)} dB`
  );
}

// 5. 10-Minute (600s) Continuous Long-Form Render + Harmonic Ecology Check
{
  const w10 = path.join(TMP_DIR, 'soak_10min.wav');
  const raw = execFileSync(BIN_PATH, [
    '--scenario', 'steady-hybrid',
    '--duration', '600',
    '--rate', '44100',
    '--seed', '20261208',
    '--route', 'headphones',
    '--samples-pack', PACK_PATH,
    '--out', w10,
  ], { encoding: 'utf8' });
  const meta = JSON.parse(raw.trim());
  assertPass(
    '10-Minute (600s) continuous real-sample render',
    meta.faultCount === 0 && meta.realtimePct < 10 && meta.chords.length >= 6,
    `renderMs=${meta.renderMs.toFixed(0)}ms (${meta.realtimePct.toFixed(2)}% CPU), faults=${meta.faultCount}, chords=${meta.chords.length} [${meta.chords.slice(0, 8).join(' -> ')}]`
  );
}

console.log(`\nSummary: ${failures === 0 ? 'ALL CHECKS PASSED' : `${failures} FAILED`}\n`);
process.exit(failures === 0 ? 0 : 1);
