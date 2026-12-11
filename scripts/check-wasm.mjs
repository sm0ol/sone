// Track the exact sources used for the shipped binary. Different LLVM versions can
// produce different bytes, so CI tests a fresh build separately.
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { posix } from 'node:path';

const root = new URL('../', import.meta.url);
const dsp = 'shared/SoneAudio/Sources/SoneDSP';
const stamp = new URL('scripts/wasm.sha256', root);
const files = ['scripts/build-wasm.sh', 'public/audio/sone-dsp.wasm'];
for (const dir of ['src', 'include']) {
  const folder = posix.join(dsp, dir);
  for (const name of readdirSync(new URL(folder, root)).sort()) {
    if (/\.(cpp|h|hpp)$/.test(name)) files.push(posix.join(folder, name));
  }
}
const hash = createHash('sha256');
for (const file of files) hash.update(file).update('\0').update(readFileSync(new URL(file, root)));
const fingerprint = hash.digest('hex') + '\n';
if (process.argv.includes('--write')) {
  writeFileSync(stamp, fingerprint);
} else if (readFileSync(stamp, 'utf8') !== fingerprint) {
  throw new Error('The shipped DSP and its sources differ. Run pnpm dsp:wasm and include the binary and scripts/wasm.sha256.');
}
