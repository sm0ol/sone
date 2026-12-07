#!/usr/bin/env node
/**
 * Sone Headless Acoustic Eval & A/B Render Harness
 *
 * Usage:
 *   node scripts/audio-eval/run-eval.mjs --tag baseline
 *   node scripts/audio-eval/run-eval.mjs --tag phase1 --compare baseline
 *   node scripts/audio-eval/run-eval.mjs --tag baseline --scenarios pure-brown,steady-hybrid
 */
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const requireFromVite = createRequire(import.meta.resolve('vite'));
const esbuild = requireFromVite('esbuild');

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const SAMPLES_DIR = path.join(ROOT, 'public/samples');
const OUT_ROOT = path.join(__dirname, 'out');
const CHROME_BIN = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

const ALL_SCENARIOS = [
  { id: 'pure-brown', durationSec: 22, sampleRate: 44100, needsSamples: [] },
  { id: 'pure-brown-warm', durationSec: 22, sampleRate: 44100, needsSamples: [] },
  {
    id: 'pure-rain-fire',
    durationSec: 66,
    sampleRate: 44100,
    needsSamples: ['/samples/atmosphere/rain.mp3', '/samples/atmosphere/fire.mp3'],
  },
  {
    id: 'pure-waves-wind',
    durationSec: 66,
    sampleRate: 44100,
    needsSamples: ['/samples/atmosphere/waves.mp3', '/samples/atmosphere/wind.mp3'],
  },
  {
    id: 'pure-thunder-bowl',
    durationSec: 66,
    sampleRate: 44100,
    needsSamples: ['/samples/atmosphere/thunder.mp3'],
  },
  { id: 'drift-ambient', durationSec: 48, sampleRate: 44100, needsSamples: 'all-music+rain+vinyl', targetAmHz: 6 },
  { id: 'steady-hybrid', durationSec: 48, sampleRate: 44100, needsSamples: 'all-music+rain', bpm: 74, targetAmHz: 14 },
  { id: 'pulse-lofi', durationSec: 48, sampleRate: 44100, needsSamples: 'all-music+rain+vinyl', bpm: 80, targetAmHz: 18 },
  { id: 'pulse-lofi-sessionB', durationSec: 36, sampleRate: 44100, needsSamples: 'all-music+rain+vinyl', bpm: 80, targetAmHz: 18 },
  { id: 'binaural-iso-check', durationSec: 6, sampleRate: 44100, needsSamples: [] },
];

function parseArgs() {
  const args = process.argv.slice(2);
  let tag = 'run';
  let compareTag = null;
  let scenarioFilter = null;
  let simulatedElapsedHours = 0;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--tag' && args[i + 1]) tag = args[++i];
    else if (args[i] === '--compare' && args[i + 1]) compareTag = args[++i];
    else if (args[i] === '--scenarios' && args[i + 1]) {
      scenarioFilter = new Set(args[++i].split(',').map((s) => s.trim()));
    } else if (args[i] === '--hours' && args[i + 1]) {
      simulatedElapsedHours = Number(args[++i]) || 0;
    }
  }
  return { tag, compareTag, scenarioFilter, simulatedElapsedHours };
}

function collectSampleMap(needs) {
  const map = {};
  const addFile = (webPath) => {
    const rel = webPath.replace(/^\/samples\//, '');
    const full = path.join(SAMPLES_DIR, rel);
    if (!fs.existsSync(full)) return;
    if (full.endsWith('.json')) {
      map[webPath] = fs.readFileSync(full, 'utf8');
    } else {
      map[webPath] = fs.readFileSync(full).toString('base64');
    }
  };

  if (Array.isArray(needs)) {
    for (const p of needs) addFile(p);
    return map;
  }

  if (typeof needs === 'string' && needs.startsWith('all-music')) {
    addFile('/samples/manifest.json');
    const manifest = JSON.parse(fs.readFileSync(path.join(SAMPLES_DIR, 'manifest.json'), 'utf8'));
    for (const entries of Object.values(manifest.instruments ?? {})) {
      for (const e of entries) addFile(e.url);
    }
    for (const val of Object.values(manifest.drums ?? {})) {
      if (typeof val === 'string') {
        addFile(val);
      } else if (Array.isArray(val)) {
        for (const item of val) {
          if (item && typeof item.url === 'string') addFile(item.url);
        }
      }
    }
    if (needs.includes('rain')) addFile('/samples/atmosphere/rain.mp3');
    if (needs.includes('vinyl')) addFile('/samples/atmosphere/vinyl.mp3');
  }
  return map;
}

async function bundleHarness() {
  const comfortPath = path.join(ROOT, 'src/audio/masterComfort.ts');
  const comfortPlugin = {
    name: 'virtual-sone-master-comfort',
    setup(build) {
      build.onResolve({ filter: /^virtual:sone-master-comfort$/ }, () => ({
        path: 'virtual:sone-master-comfort',
        namespace: 'sone-virtual',
      }));
      build.onLoad({ filter: /.*/, namespace: 'sone-virtual' }, () => {
        if (fs.existsSync(comfortPath)) {
          return {
            contents: `export { MasterComfortStage } from ${JSON.stringify(comfortPath)};`,
            resolveDir: ROOT,
            loader: 'ts',
          };
        }
        return {
          contents: `export const MasterComfortStage = null;`,
          loader: 'ts',
        };
      });
    },
  };

  const res = await esbuild.build({
    entryPoints: [path.join(__dirname, 'offlineHarness.ts')],
    bundle: true,
    write: false,
    format: 'iife',
    platform: 'browser',
    target: 'es2022',
    plugins: [comfortPlugin],
    define: {
      'import.meta.env': JSON.stringify({ BASE_URL: '/' }),
    },
  });
  return res.outputFiles[0].text;
}

function renderScenarioInChrome(bundleJs, scenario, simulatedElapsedHours) {
  const sampleMap = collectSampleMap(scenario.needsSamples);
  const tmpDir = '/tmp/sone-eval';
  fs.mkdirSync(tmpDir, { recursive: true });
  const htmlPath = path.join(tmpDir, `${scenario.id}.html`);

  const html = `<!doctype html><html><head><meta charset="utf-8"></head><body>
<script>
window.__SONE_SAMPLES__ = ${JSON.stringify(sampleMap)};
window.__SONE_SCENARIO__ = ${JSON.stringify({
    id: scenario.id,
    durationSec: scenario.durationSec,
    sampleRate: scenario.sampleRate,
    simulatedElapsedHours,
  })};
</script>
<script>${bundleJs}</script>
</body></html>`;
  fs.writeFileSync(htmlPath, html);

  const userDataDir = path.join(tmpDir, `chrome-profile-${scenario.id}`);

  return new Promise((resolve, reject) => {
    const chrome = spawn(
      CHROME_BIN,
      [
        '--headless=new',
        '--disable-gpu',
        '--no-sandbox',
        `--user-data-dir=${userDataDir}`,
        '--remote-debugging-pipe',
        `file://${htmlPath}`,
      ],
      { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] }
    );

    const toChrome = chrome.stdio[3];
    const fromChrome = chrome.stdio[4];
    let buf = '';
    let nextId = 1;
    let pageSid = null;
    let finished = false;
    let evalResultId = -1;
    let pollId = -1;

    const cleanup = () => {
      clearTimeout(timeoutHandle);
      try {
        chrome.kill();
      } catch {
        // ignore
      }
    };

    const fail = (err) => {
      if (finished) return;
      finished = true;
      cleanup();
      reject(err instanceof Error ? err : new Error(String(err)));
    };

    const timeoutHandle = setTimeout(() => {
      fail(new Error(`Timed out rendering ${scenario.id} in headless Chrome`));
    }, 45000);

    const send = (method, params = {}, sessionId) => {
      if (finished) return -1;
      const id = nextId++;
      const msg = { id, method, params };
      if (sessionId) msg.sessionId = sessionId;
      toChrome.write(JSON.stringify(msg) + '\0');
      return id;
    };

    const pollStatus = () => {
      if (finished || !pageSid) return;
      pollId = send(
        'Runtime.evaluate',
        { expression: 'document.title', returnByValue: true },
        pageSid
      );
    };

    fromChrome.on('data', (chunk) => {
      if (finished) return;
      buf += chunk.toString('utf8');
      let idx;
      while ((idx = buf.indexOf('\0')) >= 0) {
        const raw = buf.slice(0, idx);
        buf = buf.slice(idx + 1);
        if (!raw) continue;
        let msg;
        try {
          msg = JSON.parse(raw);
        } catch {
          continue;
        }

        if (
          msg.method === 'Target.targetCreated' &&
          msg.params?.targetInfo?.type === 'page' &&
          !pageSid
        ) {
          send('Target.attachToTarget', {
            targetId: msg.params.targetInfo.targetId,
            flatten: true,
          });
        } else if (msg.result?.sessionId && !pageSid) {
          pageSid = msg.result.sessionId;
          pollStatus();
        } else if (msg.id === pollId && msg.result?.result !== undefined) {
          const title = msg.result.result.value;
          if (title === 'DONE') {
            evalResultId = send(
              'Runtime.evaluate',
              {
                expression:
                  'JSON.stringify({ wav: document.getElementById("sone-eval-result")?.textContent ?? "", meta: document.getElementById("sone-eval-meta")?.textContent ?? "" })',
                returnByValue: true,
              },
              pageSid
            );
          } else if (title === 'ERROR') {
            evalResultId = send(
              'Runtime.evaluate',
              {
                expression: 'document.getElementById("sone-eval-error")?.textContent ?? "Unknown error"',
                returnByValue: true,
              },
              pageSid
            );
          } else {
            setTimeout(pollStatus, 120);
          }
        } else if (msg.id === evalResultId && msg.result?.result !== undefined) {
          const val = String(msg.result.result.value ?? '');
          if (val.startsWith('Error') || val.includes('at ') || val.length < 100) {
            fail(new Error(`Harness failed on ${scenario.id}:\n${val}`));
          } else {
            let wavB64 = val.trim();
            let meta = null;
            if (wavB64.startsWith('{')) {
              try {
                const parsed = JSON.parse(wavB64);
                wavB64 = String(parsed.wav ?? '').trim();
                meta = parsed.meta ? JSON.parse(parsed.meta) : null;
              } catch {
                // fallback
              }
            }
            finished = true;
            cleanup();
            resolve({ wavBuf: Buffer.from(wavB64, 'base64'), meta });
          }
        }
      }
    });

    chrome.on('error', fail);
    chrome.on('exit', (code) => {
      if (!finished) {
        fail(new Error(`Chrome exited prematurely (${code}) on ${scenario.id}`));
      }
    });

    send('Target.setDiscoverTargets', { discover: true });
  });
}

// --- Pure-Node Psychoacoustic & Anti-Repetition DSP Analyzer ---

function parseWav(buf) {
  const sampleRate = buf.readUInt32LE(24);
  const numChannels = buf.readUInt16LE(22);
  const dataOffset = 44;
  const totalFrames = Math.floor((buf.length - dataOffset) / (numChannels * 2));
  const left = new Float32Array(totalFrames);
  const right = new Float32Array(totalFrames);
  let off = dataOffset;
  for (let i = 0; i < totalFrames; i++) {
    left[i] = buf.readInt16LE(off) / 32768;
    right[i] = numChannels > 1 ? buf.readInt16LE(off + 2) / 32768 : left[i];
    off += numChannels * 2;
  }
  return { sampleRate, left, right, length: totalFrames };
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
      let wRe = 1;
      let wIm = 0;
      for (let j = 0; j < len >> 1; j++) {
        const uRe = re[i + j];
        const uIm = im[i + j];
        const vRe = re[i + j + (len >> 1)] * wRe - im[i + j + (len >> 1)] * wIm;
        const vIm = re[i + j + (len >> 1)] * wIm + im[i + j + (len >> 1)] * wRe;
        re[i + j] = uRe + vRe;
        im[i + j] = uIm + vIm;
        re[i + j + (len >> 1)] = uRe - vRe;
        im[i + j + (len >> 1)] = uIm - vIm;
        const nextWRe = wRe * wLenRe - wIm * wLenIm;
        wIm = wRe * wLenIm + wIm * wLenRe;
        wRe = nextWRe;
      }
    }
  }
}

function toDb(power) {
  return 10 * Math.log10(Math.max(1e-14, power));
}

function analyzeAudio(wavBuf, scenario) {
  const scenarioId = typeof scenario === 'string' ? scenario : scenario.id;
  const targetBpm = typeof scenario === 'object' ? scenario.bpm ?? null : null;
  const targetAmHz = typeof scenario === 'object' ? scenario.targetAmHz ?? null : null;
  const { sampleRate, left, right, length } = parseWav(wavBuf);
  // Skip first 1.0s fade-in settle
  const startIdx = Math.min(Math.floor(sampleRate * 1.0), Math.floor(length * 0.1));
  const usableLen = length - startIdx;

  // 1. RMS, Peak, Crest, Zero-Lag Stereo IACC
  let sumSqL = 0;
  let sumSqR = 0;
  let crossLR = 0;
  let peak = 0;
  for (let i = startIdx; i < length; i++) {
    const l = left[i];
    const r = right[i];
    sumSqL += l * l;
    sumSqR += r * r;
    crossLR += l * r;
    const a = Math.max(Math.abs(l), Math.abs(r));
    if (a > peak) peak = a;
  }
  const rmsPower = (sumSqL + sumSqR) / (2 * usableLen);
  const rmsDb = toDb(rmsPower);
  const peakDb = 20 * Math.log10(Math.max(1e-7, peak));
  const crestDb = peakDb - rmsDb;
  const iacc = crossLR / Math.max(1e-12, Math.sqrt(sumSqL * sumSqR));

  // 2. Short-term (100ms) dynamic startle variance
  const win100 = Math.max(1, Math.floor(sampleRate * 0.1));
  const frameDb = [];
  for (let i = startIdx; i + win100 <= length; i += win100) {
    let s = 0;
    for (let j = 0; j < win100; j++) {
      const m = 0.5 * (left[i + j] + right[i + j]);
      s += m * m;
    }
    frameDb.push(toDb(s / win100));
  }
  const meanFrameDb = frameDb.reduce((a, b) => a + b, 0) / Math.max(1, frameDb.length);
  const frameStdDb = Math.sqrt(
    frameDb.reduce((a, b) => a + (b - meanFrameDb) ** 2, 0) / Math.max(1, frameDb.length)
  );
  let maxJumpDb = 0;
  for (let i = 1; i < frameDb.length; i++) {
    maxJumpDb = Math.max(maxJumpDb, frameDb[i] - frameDb[i - 1]);
  }

  // 3. Averaged Welch PSD (4096-pt FFT, Hann window, 50% overlap)
  const fftSize = 4096;
  const hop = fftSize >> 1;
  const hann = new Float64Array(fftSize);
  for (let i = 0; i < fftSize; i++) hann[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / fftSize));

  const psd = new Float64Array(fftSize / 2);
  let frames = 0;
  const re = new Float64Array(fftSize);
  const im = new Float64Array(fftSize);

  for (let pos = startIdx; pos + fftSize <= length; pos += hop) {
    for (let ch = 0; ch < 2; ch++) {
      const src = ch === 0 ? left : right;
      for (let i = 0; i < fftSize; i++) {
        re[i] = src[pos + i] * hann[i];
        im[i] = 0;
      }
      fftInPlace(re, im);
      for (let k = 0; k < fftSize / 2; k++) {
        psd[k] += re[k] * re[k] + im[k] * im[k];
      }
      frames++;
    }
  }
  for (let k = 0; k < psd.length; k++) psd[k] /= Math.max(1, frames);

  const binHz = sampleRate / fftSize;
  const bandPower = (loHz, hiHz) => {
    const k0 = Math.max(1, Math.floor(loHz / binHz));
    const k1 = Math.min(psd.length - 1, Math.ceil(hiHz / binHz));
    let sum = 0;
    for (let k = k0; k <= k1; k++) sum += psd[k];
    return sum;
  };

  const octCenters = [63, 125, 250, 500, 1000, 2000, 4000, 8000];
  const octaveDb = {};
  for (const fc of octCenters) {
    if (fc * 1.414 > sampleRate * 0.48) continue;
    octaveDb[fc] = Number(toDb(bandPower(fc / Math.SQRT2, fc * Math.SQRT2)).toFixed(2));
  }

  // Linear regression of octave-band dB per octave (125 Hz -> 8 kHz or 4 kHz)
  const tiltPts = [125, 250, 500, 1000, 2000, 4000, 8000]
    .filter((f) => octaveDb[f] !== undefined)
    .map((f) => [Math.log2(f / 125), octaveDb[f]]);
  const meanX = tiltPts.reduce((a, p) => a + p[0], 0) / tiltPts.length;
  const meanY = tiltPts.reduce((a, p) => a + p[1], 0) / tiltPts.length;
  let num = 0;
  let den = 0;
  for (const [x, y] of tiltPts) {
    num += (x - meanX) * (y - meanY);
    den += (x - meanX) * (x - meanX);
  }
  const spectralTiltDbPerOct = num / Math.max(1e-9, den);

  // Ear-canal fatigue ratio: 2-5 kHz vs 200-800 Hz warmth band
  const warmthPow = bandPower(200, 800);
  const fatiguePow = bandPower(2000, 5000);
  const subMudPow = bandPower(40, 180);
  const fatigueIndexDb = toDb(fatiguePow / Math.max(1e-14, warmthPow));
  const subMudRatioDb = toDb(subMudPow / Math.max(1e-14, warmthPow));

  // 4. Loop Periodicity / Autocorrelation Detector (both waveform lag & 50ms envelope lag)
  // 4a. Envelope autocorrelation (lags 3.0s .. min(42s, dur/2))
  const envStep = Math.max(1, Math.floor(sampleRate * 0.05)); // 20 Hz envelope
  const envLen = Math.floor(usableLen / envStep);
  const env = new Float64Array(envLen);
  for (let f = 0; f < envLen; f++) {
    let s = 0;
    const base = startIdx + f * envStep;
    for (let j = 0; j < envStep; j++) {
      const m = 0.5 * (left[base + j] + right[base + j]);
      s += m * m;
    }
    env[f] = Math.sqrt(s / envStep);
  }
  const envMean = env.reduce((a, b) => a + b, 0) / Math.max(1, envLen);
  for (let f = 0; f < envLen; f++) env[f] -= envMean;

  const minLagF = Math.floor(3.0 / 0.05);
  const maxLagF = Math.min(Math.floor(42.0 / 0.05), Math.floor(envLen * 0.55));
  let maxEnvCorr = 0;
  let maxEnvLagSec = 0;
  for (let lag = minLagF; lag <= maxLagF; lag++) {
    let dot = 0;
    let eA = 0;
    let eB = 0;
    const n = envLen - lag;
    for (let i = 0; i < n; i++) {
      const a = env[i];
      const b = env[i + lag];
      dot += a * b;
      eA += a * a;
      eB += b * b;
    }
    const corr = dot / Math.max(1e-12, Math.sqrt(eA * eB));
    if (corr > maxEnvCorr) {
      maxEnvCorr = corr;
      maxEnvLagSec = lag * 0.05;
    }
  }

  // 4b. Direct waveform periodicity via FFT autocorrelation on a downsampled mono slice (4096 Hz -> catches exact buffer loops like 6.0s!)
  const dec = Math.max(1, Math.round(sampleRate / 4096));
  const dsRate = sampleRate / dec;
  const dsLen = Math.floor(usableLen / dec);
  let fftN = 1;
  while (fftN < dsLen * 2) fftN <<= 1;
  const acRe = new Float64Array(fftN);
  const acIm = new Float64Array(fftN);
  for (let i = 0; i < dsLen; i++) {
    acRe[i] = left[startIdx + i * dec];
  }
  fftInPlace(acRe, acIm);
  for (let i = 0; i < fftN; i++) {
    acRe[i] = acRe[i] * acRe[i] + acIm[i] * acIm[i];
    acIm[i] = 0;
  }
  fftInPlace(acRe, acIm); // IFFT(real symmetric) = real / fftN
  const r0 = acRe[0] / fftN;
  const minWaveLag = Math.floor(3.0 * dsRate);
  const maxWaveLag = Math.min(Math.floor(40.0 * dsRate), Math.floor(dsLen * 0.6));
  let maxWaveCorr = 0;
  let maxWaveLagSec = 0;
  for (let lag = minWaveLag; lag <= maxWaveLag; lag++) {
    // Normalize by overlap fraction so long lags aren't attenuated
    const overlapFrac = (dsLen - lag) / dsLen;
    const val = (acRe[lag] / fftN) / Math.max(1e-12, r0 * overlapFrac);
    if (val > maxWaveCorr) {
      maxWaveCorr = val;
      maxWaveLagSec = lag / dsRate;
    }
  }

  // 5. Musicality & MIR Suite (Plomp-Levelt Roughness, 12-Bin Chroma SSM, Onset Micro-Timing, Neural AM SNR)
  let musicality = null;
  if (scenarioId !== 'binaural-iso-check') {
    // 5a. Plomp-Levelt / Vassilakis Sensory Roughness & 12-Bin Chroma Vectors
    const mFft = 4096;
    const mRe = new Float64Array(mFft);
    const mIm = new Float64Array(mFft);
    const mHann = new Float64Array(mFft);
    for (let i = 0; i < mFft; i++) mHann[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / mFft));
    const mBinHz = sampleRate / mFft;

    const roughFrames = [];
    const roughHop = Math.max(mFft >> 1, Math.floor(sampleRate * 0.25));
    const minPeakBin = Math.max(2, Math.floor(90 / mBinHz));
    const maxPeakBin = Math.min(mFft / 2 - 2, Math.ceil(4200 / mBinHz));

    for (let pos = startIdx; pos + mFft <= length; pos += roughHop) {
      for (let i = 0; i < mFft; i++) {
        mRe[i] = 0.5 * (left[pos + i] + right[pos + i]) * mHann[i];
        mIm[i] = 0;
      }
      fftInPlace(mRe, mIm);
      const mag = new Float64Array(mFft / 2);
      let maxMag = 1e-12;
      for (let k = minPeakBin - 1; k <= maxPeakBin + 1; k++) {
        mag[k] = Math.hypot(mRe[k], mIm[k]);
        if (mag[k] > maxMag) maxMag = mag[k];
      }
      const peaks = [];
      const thresh = maxMag * 0.02; // -34 dB below frame max
      for (let k = minPeakBin; k <= maxPeakBin; k++) {
        if (mag[k] > thresh && mag[k] >= mag[k - 1] && mag[k] >= mag[k + 1]) {
          peaks.push([k * mBinHz, mag[k] / maxMag]);
        }
      }
      peaks.sort((a, b) => b[1] - a[1]);
      const top = peaks.slice(0, 18);
      let diss = 0;
      for (let i = 0; i < top.length; i++) {
        const [f1, a1] = top[i];
        for (let j = i + 1; j < top.length; j++) {
          const [f2, a2] = top[j];
          const fMin = f1 < f2 ? f1 : f2;
          const df = Math.abs(f2 - f1);
          const s = 0.24 / (0.021 * fMin + 19);
          const x = s * df;
          if (x > 2.5) continue;
          const minA = a1 < a2 ? a1 : a2;
          const ampW = Math.pow(a1 * a2, 0.1) * 0.5 * Math.pow((2 * minA) / (a1 + a2), 3.11);
          diss += ampW * (Math.exp(-3.5 * x) - Math.exp(-5.75 * x));
        }
      }
      roughFrames.push(diss);
    }
    roughFrames.sort((a, b) => a - b);
    const roughnessMean =
      roughFrames.reduce((a, b) => a + b, 0) / Math.max(1, roughFrames.length);
    const roughnessP95 = roughFrames[Math.min(roughFrames.length - 1, Math.floor(roughFrames.length * 0.95))] ?? 0;

    // 5b. 1-Second 12-Bin Chroma Self-Similarity Matrix (SSM) & Foote Novelty
    const secStep = sampleRate;
    const chromaFrames = [];
    const minChBin = Math.max(2, Math.floor(65 / mBinHz));
    const maxChBin = Math.min(mFft / 2 - 1, Math.ceil(1975 / mBinHz));
    for (let pos = startIdx; pos + mFft <= length; pos += secStep) {
      const ch = new Float64Array(12);
      for (const off of [0, Math.floor(secStep * 0.45)]) {
        if (pos + off + mFft > length) continue;
        for (let i = 0; i < mFft; i++) {
          mRe[i] = 0.5 * (left[pos + off + i] + right[pos + off + i]) * mHann[i];
          mIm[i] = 0;
        }
        fftInPlace(mRe, mIm);
        for (let k = minChBin; k <= maxChBin; k++) {
          const hz = k * mBinHz;
          const pc = ((Math.round(69 + 12 * Math.log2(hz / 440)) % 12) + 12) % 12;
          ch[pc] += Math.hypot(mRe[k], mIm[k]);
        }
      }
      let norm = 0;
      for (let p = 0; p < 12; p++) norm += ch[p] * ch[p];
      norm = Math.sqrt(norm);
      if (norm > 1e-12) {
        for (let p = 0; p < 12; p++) ch[p] /= norm;
      }
      chromaFrames.push(ch);
    }

    const nCh = chromaFrames.length;
    let themeSum = 0;
    let themeCnt = 0;
    let shortLagSum = 0;
    let shortLagCnt = 0;
    let midLagSum = 0;
    let midLagCnt = 0;
    const ssm = Array.from({ length: nCh }, () => new Float64Array(nCh));
    for (let i = 0; i < nCh; i++) {
      for (let j = i; j < nCh; j++) {
        let dot = 0;
        for (let p = 0; p < 12; p++) dot += chromaFrames[i][p] * chromaFrames[j][p];
        ssm[i][j] = dot;
        ssm[j][i] = dot;
        const lag = j - i;
        if (lag >= 4) {
          themeSum += dot;
          themeCnt++;
        }
        if (lag >= 4 && lag <= 8) {
          midLagSum += dot;
          midLagCnt++;
        }
        if (lag >= 11 && lag <= 14) {
          shortLagSum += dot;
          shortLagCnt++;
        }
      }
    }
    const chromaThemeCoherence = themeCnt > 0 ? themeSum / themeCnt : 0;
    const chromaShortLoop =
      (shortLagCnt > 0 ? shortLagSum / shortLagCnt : 0) -
      (midLagCnt > 0 ? midLagSum / midLagCnt : 0);

    // Foote checkerboard novelty (radius = 4s => 8s window)
    let footeNoveltyMax = 0;
    const rad = 4;
    if (nCh >= rad * 2 + 2) {
      let kNorm = 0;
      for (let a = -rad; a <= rad; a++) {
        for (let b = -rad; b <= rad; b++) {
          if (a === 0 || b === 0) continue;
          kNorm += Math.exp(-(a * a + b * b) / (2 * 2.2 * 2.2));
        }
      }
      for (let c = rad; c < nCh - rad; c++) {
        let nov = 0;
        for (let a = -rad; a <= rad; a++) {
          for (let b = -rad; b <= rad; b++) {
            if (a === 0 || b === 0) continue;
            const sign = a * b > 0 ? 1 : -1;
            const g = Math.exp(-(a * a + b * b) / (2 * 2.2 * 2.2));
            nov += sign * g * ssm[c + a][c + b];
          }
        }
        const scaled = nov / Math.max(1e-9, kNorm);
        if (scaled > footeNoveltyMax) footeNoveltyMax = scaled;
      }
    }

    // 5c. Onset Micro-Timing Tightness (for rhythmic modes) & 1.2-5.5 kHz Neural AM Envelope SNR
    let onsetMeanMs = null;
    let onsetStdMs = null;
    let neuralAmSnrDb = null;

    if (targetBpm || targetAmHz) {
      const sFft = 512;
      const sHop = 256;
      const sHann = new Float64Array(sFft);
      for (let i = 0; i < sFft; i++) sHann[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / sFft));
      const sRe = new Float64Array(sFft);
      const sIm = new Float64Array(sFft);
      const sBinHz = sampleRate / sFft;
      const kAmLo = Math.max(1, Math.floor(1200 / sBinHz));
      const kAmHi = Math.min(sFft / 2 - 1, Math.ceil(5500 / sBinHz));
      const kFluxLo = Math.max(1, Math.floor(150 / sBinHz));
      const kFluxHi = Math.min(sFft / 2 - 1, Math.ceil(6000 / sBinHz));

      const numSFrames = Math.floor((usableLen - sFft) / sHop);
      const amEnv = new Float64Array(Math.max(0, numSFrames));
      const flux = new Float64Array(Math.max(0, numSFrames));
      const prevMag = new Float64Array(sFft / 2);

      for (let f = 0; f < numSFrames; f++) {
        const base = startIdx + f * sHop;
        for (let i = 0; i < sFft; i++) {
          sRe[i] = 0.5 * (left[base + i] + right[base + i]) * sHann[i];
          sIm[i] = 0;
        }
        fftInPlace(sRe, sIm);
        let amSum = 0;
        let flSum = 0;
        for (let k = kFluxLo; k <= kFluxHi; k++) {
          const m = Math.hypot(sRe[k], sIm[k]);
          if (k >= kAmLo && k <= kAmHi) amSum += m * m;
          const lm = Math.log1p(10 * m);
          const diff = lm - prevMag[k];
          if (diff > 0) flSum += diff;
          prevMag[k] = lm;
        }
        amEnv[f] = Math.sqrt(amSum);
        flux[f] = flSum;
      }

      if (targetBpm && numSFrames > 32) {
        const fMean = flux.reduce((a, b) => a + b, 0) / numSFrames;
        let fVar = 0;
        for (let i = 0; i < numSFrames; i++) fVar += (flux[i] - fMean) ** 2;
        const fStd = Math.sqrt(fVar / numSFrames);
        const fThresh = fMean + 1.45 * fStd;
        const stepSec = 60 / targetBpm / 4;
        const errs = [];
        let lastOnsetT = -1;
        for (let i = 2; i < numSFrames - 2; i++) {
          if (
            flux[i] > fThresh &&
            flux[i] >= flux[i - 1] &&
            flux[i] >= flux[i + 1]
          ) {
            const tSec = (startIdx + i * sHop) / sampleRate;
            if (tSec - lastOnsetT < 0.095) continue;
            lastOnsetT = tSec;
            // Distance from nearest 16th-note grid (0.06s scheduler offset)
            const rel = tSec - 0.06;
            const gridIdx = Math.round(rel / stepSec);
            const errMs = (rel - gridIdx * stepSec) * 1000;
            errs.push(errMs);
          }
        }
        if (errs.length >= 6) {
          const meanE = errs.reduce((a, b) => a + b, 0) / errs.length;
          const stdE = Math.sqrt(
            errs.reduce((a, b) => a + (b - meanE) ** 2, 0) / errs.length
          );
          onsetMeanMs = Number(meanE.toFixed(1));
          onsetStdMs = Number(stdE.toFixed(1));
        }
      }

      if (targetAmHz && numSFrames >= 256) {
        let eFft = 256;
        while (eFft * 2 <= numSFrames && eFft < 8192) eFft <<= 1;
        const eRe = new Float64Array(eFft);
        const eIm = new Float64Array(eFft);
        let eMean = 0;
        for (let i = 0; i < eFft; i++) eMean += amEnv[i];
        eMean /= eFft;
        for (let i = 0; i < eFft; i++) {
          const w = 0.5 * (1 - Math.cos((2 * Math.PI * i) / eFft));
          eRe[i] = (amEnv[i] - eMean) * w;
        }
        fftInPlace(eRe, eIm);
        const envRate = sampleRate / sHop;
        const eBinHz = envRate / eFft;
        let peakPow = 1e-18;
        const bgPows = [];
        const kLo = Math.max(2, Math.floor((targetAmHz - 3.5) / eBinHz));
        const kHi = Math.min(eFft / 2 - 1, Math.ceil((targetAmHz + 3.5) / eBinHz));
        for (let k = kLo; k <= kHi; k++) {
          const f = k * eBinHz;
          const p = eRe[k] * eRe[k] + eIm[k] * eIm[k];
          if (Math.abs(f - targetAmHz) <= 0.65) {
            if (p > peakPow) peakPow = p;
          } else if (Math.abs(f - targetAmHz) >= 1.0) {
            bgPows.push(p);
          }
        }
        bgPows.sort((a, b) => a - b);
        const medBg = bgPows[Math.floor(bgPows.length / 2)] ?? 1e-18;
        neuralAmSnrDb = Number(toDb(peakPow / Math.max(1e-18, medBg)).toFixed(2));
      }
    }

    musicality = {
      roughnessMean: Number(roughnessMean.toFixed(3)),
      roughnessP95: Number(roughnessP95.toFixed(3)),
      chromaThemeCoherence: Number(chromaThemeCoherence.toFixed(3)),
      chromaShortLoop: Number(chromaShortLoop.toFixed(3)),
      footeNoveltyMax: Number(footeNoveltyMax.toFixed(3)),
      onsetMeanMs,
      onsetStdMs,
      neuralAmSnrDb,
    };
  }

  // 6. Binaural Channel Separation Check (for binaural-iso-check)
  let binauralReport = null;
  if (scenarioId === 'binaural-iso-check') {
    const bFft = 32768;
    const measurePeak = (sig) => {
      const r = new Float64Array(bFft);
      const imArr = new Float64Array(bFft);
      const off = Math.min(startIdx, Math.max(0, sig.length - bFft));
      for (let i = 0; i < bFft && off + i < sig.length; i++) {
        const w = 0.5 * (1 - Math.cos((2 * Math.PI * i) / bFft));
        r[i] = sig[off + i] * w;
      }
      fftInPlace(r, imArr);
      const mag = new Float64Array(bFft / 2);
      let bestK = 1;
      for (let k = 10; k < Math.min(bFft / 2, Math.floor((600 * bFft) / sampleRate)); k++) {
        mag[k] = r[k] * r[k] + imArr[k] * imArr[k];
        if (mag[k] > mag[bestK]) bestK = k;
      }
      return { peakHz: (bestK * sampleRate) / bFft, peakBin: bestK, mag };
    };
    const lM = measurePeak(left);
    const rM = measurePeak(right);
    const lAtR = lM.mag[rM.peakBin];
    const rAtL = rM.mag[lM.peakBin];
    const sepL = toDb(lM.mag[lM.peakBin] / Math.max(1e-18, lAtR));
    const sepR = toDb(rM.mag[rM.peakBin] / Math.max(1e-18, rAtL));
    binauralReport = {
      leftPeakHz: Number(lM.peakHz.toFixed(2)),
      rightPeakHz: Number(rM.peakHz.toFixed(2)),
      beatHz: Number(Math.abs(rM.peakHz - lM.peakHz).toFixed(2)),
      channelSeparationDb: Number(Math.min(sepL, sepR).toFixed(1)),
    };
  }

  return {
    rmsDb: Number(rmsDb.toFixed(2)),
    peakDb: Number(peakDb.toFixed(2)),
    crestDb: Number(crestDb.toFixed(2)),
    startleStdDb: Number(frameStdDb.toFixed(2)),
    maxJumpDb: Number(maxJumpDb.toFixed(2)),
    spectralTiltDbPerOct: Number(spectralTiltDbPerOct.toFixed(2)),
    fatigueIndexDb: Number(fatigueIndexDb.toFixed(2)),
    subMudRatioDb: Number(subMudRatioDb.toFixed(2)),
    iacc: Number(iacc.toFixed(3)),
    maxWaveLoopCorr: Number(maxWaveCorr.toFixed(3)),
    maxWaveLoopLagSec: Number(maxWaveLagSec.toFixed(2)),
    maxEnvLoopCorr: Number(maxEnvCorr.toFixed(3)),
    maxEnvLoopLagSec: Number(maxEnvLagSec.toFixed(2)),
    octaveDb,
    musicality,
    binaural: binauralReport,
  };
}

function encodeMp3(wavPath, mp3Path) {
  execFileSync(
    'ffmpeg',
    ['-y', '-loglevel', 'error', '-i', wavPath, '-codec:a', 'libmp3lame', '-b:a', '192k', mp3Path],
    { stdio: 'ignore' }
  );
}

async function main() {
  const { tag, compareTag, scenarioFilter, simulatedElapsedHours } = parseArgs();
  const outDir = path.join(OUT_ROOT, tag);
  fs.mkdirSync(outDir, { recursive: true });

  console.log(`\n[Sone Acoustic Eval] Bundling offline harness (tag="${tag}")...`);
  const bundleJs = await bundleHarness();

  const scenarios = ALL_SCENARIOS.filter((s) => !scenarioFilter || scenarioFilter.has(s.id));
  const results = {};

  for (const sc of scenarios) {
    const t0 = Date.now();
    process.stdout.write(`  Rendering ${sc.id} (${sc.durationSec}s @ ${sc.sampleRate}Hz)... `);
    const { wavBuf, meta } = await renderScenarioInChrome(bundleJs, sc, simulatedElapsedHours);
    const wavPath = path.join(outDir, `${sc.id}.wav`);
    const mp3Path = path.join(outDir, `${sc.id}.mp3`);
    fs.writeFileSync(wavPath, wavBuf);
    encodeMp3(wavPath, mp3Path);

    const metrics = analyzeAudio(wavBuf, sc);
    if (meta && meta.keyLabel) {
      metrics.sessionMeta = meta;
    }
    results[sc.id] = metrics;
    const elapsed = ((Date.now() - t0) / 1000).toFixed(1);
    const metaStr =
      meta && meta.keyLabel
        ? ` | Key=${meta.keyLabel} (${meta.modalFamily}) [${(meta.chords ?? []).slice(0, 6).join('->')}]`
        : '';
    const musStr = metrics.musicality
      ? ` | RoughP95=${metrics.musicality.roughnessP95} ChromaCoh=${metrics.musicality.chromaThemeCoherence} ShortLoop=${metrics.musicality.chromaShortLoop}${metrics.musicality.onsetMeanMs !== null ? ` Pocket=${metrics.musicality.onsetMeanMs}±${metrics.musicality.onsetStdMs}ms` : ''}${metrics.musicality.neuralAmSnrDb !== null ? ` AM_SNR=${metrics.musicality.neuralAmSnrDb}dB` : ''}`
      : '';
    console.log(
      `done (${elapsed}s) | Tilt=${metrics.spectralTiltDbPerOct} dB/oct | 2-5kFatigue=${metrics.fatigueIndexDb} dB | WaveLoop=${metrics.maxWaveLoopCorr}@${metrics.maxWaveLoopLagSec}s | EnvLoop=${metrics.maxEnvLoopCorr}@${metrics.maxEnvLoopLagSec}s${musStr}${metaStr}`
    );
  }

  fs.writeFileSync(path.join(outDir, 'metrics.json'), JSON.stringify(results, null, 2));

  if (compareTag) {
    const basePath = path.join(OUT_ROOT, compareTag, 'metrics.json');
    if (fs.existsSync(basePath)) {
      const base = JSON.parse(fs.readFileSync(basePath, 'utf8'));
      console.log(`\n=== COMPARISON: ${compareTag} -> ${tag} ===`);
      for (const id of Object.keys(results)) {
        const a = base[id];
        const b = results[id];
        if (!a) continue;
        const fmtDelta = (k, unit = '') => {
          const d = Number((b[k] - a[k]).toFixed(3));
          const sign = d > 0 ? '+' : '';
          return `${a[k]} -> ${b[k]}${unit} (${sign}${d})`;
        };
        console.log(`\n[${id}]`);
        console.log(`  WaveLoopCorr : ${fmtDelta('maxWaveLoopCorr')}`);
        console.log(`  EnvLoopCorr  : ${fmtDelta('maxEnvLoopCorr')}`);
        console.log(`  2-5k Fatigue : ${fmtDelta('fatigueIndexDb', ' dB')}`);
        console.log(`  SpectralTilt : ${fmtDelta('spectralTiltDbPerOct', ' dB/oct')}`);
        console.log(`  CrestFactor  : ${fmtDelta('crestDb', ' dB')}`);
        console.log(`  StartleStd   : ${fmtDelta('startleStdDb', ' dB')}`);
        console.log(`  Stereo IACC  : ${fmtDelta('iacc')}`);
        if (b.binaural) {
          console.log(
            `  Binaural     : L=${b.binaural.leftPeakHz}Hz R=${b.binaural.rightPeakHz}Hz beat=${b.binaural.beatHz}Hz sep=${b.binaural.channelSeparationDb}dB`
          );
        }
      }
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
