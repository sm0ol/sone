#!/usr/bin/env bash
set -euo pipefail

# Syncs the built Sone web engine (dist/) into ios/Sone/WebDist/ and ensures the iOS app icon exists.
# Usage: bash ios/scripts/sync-web.sh [--skip-build]

ROOT_DIR="$(cd "$(dirname "$0")/../.." && pwd)"
IOS_DIR="$ROOT_DIR/ios"
WEB_DIST="$IOS_DIR/Sone/WebDist"
ICON_SRC="$ROOT_DIR/macos/.build/icon_1024.png"
ICON_DST="$IOS_DIR/Sone/Assets.xcassets/AppIcon.appiconset/AppIcon.png"

SKIP_BUILD=0
for arg in "$@"; do
  case "$arg" in
    --skip-build)
      SKIP_BUILD=1
      ;;
    -h|--help)
      echo "Usage: bash ios/scripts/sync-web.sh [--skip-build]"
      exit 0
      ;;
    *)
      echo "Unknown option: $arg" >&2
      exit 1
      ;;
  esac
done

cd "$ROOT_DIR"

if [[ "$SKIP_BUILD" -eq 1 && -f "$ROOT_DIR/dist/index.html" ]]; then
  echo "1/3 Reusing existing web build (dist/)..."
else
  echo "1/3 Building Sone web engine (dist/)..."
  pnpm run build
fi

echo "2/3 Syncing dist/ -> ios/Sone/WebDist/..."
rm -rf "$WEB_DIST"
mkdir -p "$WEB_DIST"
cp -R "$ROOT_DIR/dist/." "$WEB_DIST/"

# Remove browser-only service worker, Cloudflare Pages config & OG share cards from native iOS bundle
rm -rf "$WEB_DIST/og"
rm -f "$WEB_DIST/sw.js" "$WEB_DIST/workbox-"*.js "$WEB_DIST/_routes.json" "$WEB_DIST/_headers"

echo "3/3 Ensuring 1024x1024 Sone AppIcon.png..."
if [[ ! -f "$ICON_DST" ]]; then
  if [[ ! -f "$ICON_SRC" ]]; then
    node "$ROOT_DIR/macos/scripts/generate-icon.mjs"
  fi
  cp "$ICON_SRC" "$ICON_DST"
fi

SIZE_HUMAN="$(du -sh "$WEB_DIST" | awk '{print $1}')"
echo ""
echo "Synced Sone iOS assets ($SIZE_HUMAN) -> ios/Sone/WebDist/"
echo "Open in Xcode: open \"$IOS_DIR/Sone.xcodeproj\""
