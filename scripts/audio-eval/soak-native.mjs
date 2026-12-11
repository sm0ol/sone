import { execFileSync } from 'node:child_process';
import { randomInt } from 'node:crypto';
import { prepareRenderer } from './native-tools.mjs';

const seconds = Number(process.argv[2] ?? 8 * 3600);
const seed = Number(process.argv[3] ?? randomInt(1, 2 ** 32));
if (!Number.isInteger(seconds) || seconds < 1 || seconds > 28800 || !Number.isSafeInteger(seed)) {
  throw new Error('Usage: pnpm dsp:soak [seconds 1..28800] [seed]');
}
const { BIN_PATH, PACK_PATH } = prepareRenderer();
console.log('Streaming native Steady render for', seconds, 'seconds with seed', seed);
const result = JSON.parse(execFileSync(BIN_PATH, [
  '--stream', '--scenario', 'steady-hybrid', '--samples-pack', PACK_PATH,
  '--duration', String(seconds), '--seed', String(seed), '--rate', '44100',
], { encoding: 'utf8' }));
console.log(result);
if (!result.samplesLoaded || result.faultCount || result.rms < 0.001 ||
    (seconds >= 600 && result.chords.length < 6)) throw new Error('Soak failed');
