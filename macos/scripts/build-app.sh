#!/usr/bin/env bash
set -euo pipefail

# Builds dist-mac/Sone.app cleanly (gracefully quitting any running instance first).
# Usage: bash macos/scripts/build-app.sh [--skip-build] [--install] [--relaunch]

ROOT_DIR="$(cd "$(dirname "$0")/../.." && pwd)"
MACOS_DIR="$ROOT_DIR/macos"
DIST_WEB="$ROOT_DIR/dist"
OUT_DIR="$ROOT_DIR/dist-mac"
APP_BUNDLE="$OUT_DIR/Sone.app"
INSTALL_BUNDLE="/Applications/Sone.app"

SKIP_BUILD=0
INSTALL_APP=0
RELAUNCH_APP=0

for arg in "$@"; do
  case "$arg" in
    --skip-build)
      SKIP_BUILD=1
      ;;
    --install)
      INSTALL_APP=1
      ;;
    --relaunch)
      RELAUNCH_APP=1
      ;;
    -h|--help)
      echo "Usage: bash macos/scripts/build-app.sh [--skip-build] [--install] [--relaunch]"
      echo "  --skip-build  Reuse existing dist/ instead of running pnpm run build"
      echo "  --install     Copy Sone.app to /Applications/Sone.app"
      echo "  --relaunch    Launch the updated Sone.app after building"
      exit 0
      ;;
    *)
      echo "Unknown option: $arg" >&2
      exit 1
      ;;
  esac
done

quit_running_sone() {
  if pgrep -x Sone >/dev/null 2>&1; then
    echo "Quitting running Sone.app..."
    pkill -TERM -x Sone >/dev/null 2>&1 || true
    for _ in 1 2 3 4 5 6; do
      if ! pgrep -x Sone >/dev/null 2>&1; then
        return 0
      fi
      sleep 0.3
    done
    pkill -KILL -x Sone >/dev/null 2>&1 || true
    sleep 0.2
  fi
}

cd "$ROOT_DIR"

if [[ "$SKIP_BUILD" -eq 1 && -f "$DIST_WEB/index.html" ]]; then
  echo "1/4 Reusing existing web build (dist/)..."
else
  echo "1/4 Building Sone web engine (dist/)..."
  pnpm run build
fi

if [[ ! -f "$MACOS_DIR/Resources/Sone.icns" ]]; then
  echo "Generating Sone.icns..."
  node "$MACOS_DIR/scripts/generate-icon.mjs"
fi

echo "2/4 Compiling native Swift 6 binary (release)..."
cd "$MACOS_DIR"
swift build -c release

BIN_PATH="$(swift build -c release --show-bin-path)/Sone"
if [[ ! -f "$BIN_PATH" ]]; then
  echo "Error: compiled binary not found at $BIN_PATH" >&2
  exit 1
fi

quit_running_sone

echo "3/4 Assembling $APP_BUNDLE..."
rm -rf "$APP_BUNDLE"
mkdir -p "$APP_BUNDLE/Contents/MacOS"
mkdir -p "$APP_BUNDLE/Contents/Resources/web"

cp "$BIN_PATH" "$APP_BUNDLE/Contents/MacOS/Sone"
chmod +x "$APP_BUNDLE/Contents/MacOS/Sone"
cp "$MACOS_DIR/Resources/Info.plist" "$APP_BUNDLE/Contents/Info.plist"
cp "$MACOS_DIR/Resources/Sone.icns" "$APP_BUNDLE/Contents/Resources/Sone.icns"
cp -R "$DIST_WEB/." "$APP_BUNDLE/Contents/Resources/web/"

# Remove browser-only service worker, Cloudflare Pages config & OG share cards from desktop app bundle to keep it tiny
rm -rf "$APP_BUNDLE/Contents/Resources/web/og"
rm -f "$APP_BUNDLE/Contents/Resources/web/sw.js" "$APP_BUNDLE/Contents/Resources/web/workbox-"*.js \
  "$APP_BUNDLE/Contents/Resources/web/_routes.json" "$APP_BUNDLE/Contents/Resources/web/_headers"

echo "4/4 Ad-hoc signing Sone.app for local macOS execution..."
codesign --force --deep --sign - "$APP_BUNDLE"

LAUNCH_TARGET="$APP_BUNDLE"
if [[ "$INSTALL_APP" -eq 1 ]]; then
  echo "Installing -> $INSTALL_BUNDLE..."
  rm -rf "$INSTALL_BUNDLE"
  cp -R "$APP_BUNDLE" "$INSTALL_BUNDLE"
  LAUNCH_TARGET="$INSTALL_BUNDLE"
fi

SIZE_HUMAN="$(du -sh "$APP_BUNDLE" | awk '{print $1}')"
echo ""
echo "Built $APP_BUNDLE ($SIZE_HUMAN)"

if [[ "$INSTALL_APP" -eq 1 ]]; then
  echo "Installed $INSTALL_BUNDLE"
elif [[ -d "$INSTALL_BUNDLE" ]]; then
  echo "Note: /Applications/Sone.app exists (pass --install or run pnpm ship:install to update it)"
fi

if [[ "$RELAUNCH_APP" -eq 1 ]]; then
  echo "Launching $LAUNCH_TARGET..."
  open "$LAUNCH_TARGET"
else
  echo "Launch with: open \"$LAUNCH_TARGET\""
fi
