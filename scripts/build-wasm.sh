#!/usr/bin/env bash
set -euo pipefail

# Builds Sone's shared freestanding C++20 DSP core into a zero-import WebAssembly
# reactor module at public/audio/sone-dsp.wasm and verifies zero external imports.

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
DSP_DIR="$ROOT_DIR/shared/SoneAudio/Sources/SoneDSP"
OUT_DIR="$ROOT_DIR/public/audio"
BUILD_DIR="$ROOT_DIR/.tmp-wasm-build"

CLANG="${SONE_WASM_CLANG:-/opt/homebrew/opt/llvm@20/bin/clang++}"
WASM_LD="${SONE_WASM_LD:-/opt/homebrew/opt/lld@20/bin/wasm-ld}"

if [[ ! -x "$CLANG" ]]; then
  CLANG="$(command -v clang++ || true)"
fi
if [[ ! -x "$WASM_LD" ]]; then
  WASM_LD="$(command -v wasm-ld || true)"
fi

if [[ -z "$CLANG" || ! -x "$CLANG" || -z "$WASM_LD" || ! -x "$WASM_LD" ]]; then
  echo "Error: LLVM clang++ (wasm32) and wasm-ld are required to build sone-dsp.wasm." >&2
  echo "Install with: brew install llvm@20 lld@20" >&2
  exit 1
fi

mkdir -p "$BUILD_DIR" "$OUT_DIR"

SOURCES=(
  "$DSP_DIR/src/sone_engine.cpp"
  "$DSP_DIR/src/sone_wasm_exports.cpp"
)

# Lower zeroing and copies to WASM instructions even on LLVM 18, which
# otherwise emits calls to libc in this freestanding build.
OBJS=()
for src in "${SOURCES[@]}"; do
  base="$(basename "$src" .cpp)"
  obj="$BUILD_DIR/${base}.o"
  "$CLANG" \
    --target=wasm32 \
    -mbulk-memory \
    -std=c++20 \
    -O3 \
    -ffunction-sections \
    -fdata-sections \
    -fno-exceptions \
    -fno-rtti \
    -fno-threadsafe-statics \
    -ffp-contract=off \
    -nostdlib \
    -DSONE_DSP_WASM=1 \
    -I"$DSP_DIR/include" \
    -I"$DSP_DIR/src" \
    -c "$src" \
    -o "$obj"
  OBJS+=("$obj")
done

# Fixed linear memory: 80 MiB initial & max (1280 x 64 KiB pages) — plenty for DSP engine arena
# (~2.5 MiB) + decoded stereo piano/rhodes/atmosphere micro-sample PCM bank (~60 MiB) + zero dynamic growth pauses!
WASM_OUT="$OUT_DIR/sone-dsp.wasm"
"$WASM_LD" \
  --no-entry \
  --export-dynamic \
  --gc-sections \
  --strip-all \
  --initial-memory=83886080 \
  --max-memory=83886080 \
  "${OBJS[@]}" \
  -o "$WASM_OUT"

# Verify zero external imports & valid module instantiation in Node
node - "$WASM_OUT" <<'NODE'
const fs = require('node:fs');
const crypto = require('node:crypto');
const wasmPath = process.argv[2];
const bytes = fs.readFileSync(wasmPath);
const sha256 = crypto.createHash('sha256').update(bytes).digest('hex');
WebAssembly.compile(bytes).then((mod) => {
  const imports = WebAssembly.Module.imports(mod);
  const exportsList = WebAssembly.Module.exports(mod).map((e) => e.name);
  if (imports.length > 0) {
    console.error('FATAL: sone-dsp.wasm must have 0 imports, found:', imports);
    process.exit(1);
  }
  console.log(
    `Built ${wasmPath} (${(bytes.length / 1024).toFixed(1)} KiB, 0 imports, ${exportsList.length} exports, sha256=${sha256.slice(0, 12)})`
  );
}).catch((err) => {
  console.error('FATAL: invalid WASM module:', err);
  process.exit(1);
});
NODE

rm -rf "$BUILD_DIR"
node "$ROOT_DIR/scripts/check-wasm.mjs" --write
