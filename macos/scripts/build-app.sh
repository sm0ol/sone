#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/../.." && pwd)"
MACOS_DIR="$ROOT_DIR/macos"
DIST_WEB="$ROOT_DIR/dist"
OUT_DIR="$ROOT_DIR/dist-mac"
APP_BUNDLE="$OUT_DIR/Sone.app"

echo "1/4 Building Sone web engine (dist/)..."
cd "$ROOT_DIR"
npm run build

if [ ! -f "$MACOS_DIR/Resources/Sone.icns" ]; then
  echo "Generating Sone.icns..."
  node "$MACOS_DIR/scripts/generate-icon.mjs"
fi

echo "2/4 Compiling native Swift 6 binary (release)..."
cd "$MACOS_DIR"
swift build -c release

BIN_PATH="$(swift build -c release --show-bin-path)/Sone"
if [ ! -f "$BIN_PATH" ]; then
  echo "Error: compiled binary not found at $BIN_PATH" >&2
  exit 1
fi

echo "3/4 Assembling $APP_BUNDLE..."
rm -rf "$APP_BUNDLE"
mkdir -p "$APP_BUNDLE/Contents/MacOS"
mkdir -p "$APP_BUNDLE/Contents/Resources/web"

cp "$BIN_PATH" "$APP_BUNDLE/Contents/MacOS/Sone"
chmod +x "$APP_BUNDLE/Contents/MacOS/Sone"
cp "$MACOS_DIR/Resources/Info.plist" "$APP_BUNDLE/Contents/Info.plist"
cp "$MACOS_DIR/Resources/Sone.icns" "$APP_BUNDLE/Contents/Resources/Sone.icns"
cp -R "$DIST_WEB/." "$APP_BUNDLE/Contents/Resources/web/"

# Remove browser-only service worker & OG share cards from desktop app bundle to keep it tiny
rm -rf "$APP_BUNDLE/Contents/Resources/web/og"
rm -f "$APP_BUNDLE/Contents/Resources/web/sw.js" "$APP_BUNDLE/Contents/Resources/web/workbox-"*.js

echo "4/4 Ad-hoc signing Sone.app for local macOS execution..."
codesign --force --deep --sign - "$APP_BUNDLE"

SIZE_HUMAN="$(du -sh "$APP_BUNDLE" | awk '{print $1}')"
echo ""
echo "Built $APP_BUNDLE ($SIZE_HUMAN)"
echo "Launch with: open \"$APP_BUNDLE\""
