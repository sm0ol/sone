import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Use the same TypeScript bundler as Vite without starting a dev server.
const esbuild = createRequire(import.meta.resolve('vite'))('esbuild');
const dir = mkdtempSync(join(tmpdir(), 'sone-tests-'));
try {
  const outfile = join(dir, 'regressions.mjs');
  esbuild.buildSync({
    entryPoints: ['scripts/tests/regressions.mjs'],
    jsx: 'automatic',
    // React's server renderer uses require() for Node built-ins.
    banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" },
    bundle: true, platform: 'node', format: 'esm', sourcemap: 'inline', outfile,
  });
  execFileSync(process.execPath, ['--enable-source-maps', '--test', outfile], { stdio: 'inherit' });
} finally {
  rmSync(dir, { recursive: true, force: true });
}
