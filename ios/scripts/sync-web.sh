#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/../.." && pwd)"
IOS_DIR="$ROOT_DIR/ios"
WEB_DIST="$IOS_DIR/Sone/WebDist"
ICON_SRC="$ROOT_DIR/macos/.build/icon_1024.png"
ICON_DST="$IOS_DIR/Sone/Assets.xcassets/AppIcon.appiconset/AppIcon.png"

echo "1/3 Building Sone web engine (dist/)..."
cd "$ROOT_DIR"
npm run build

echo "2/3 Syncing dist/ -> ios/Sone/WebDist/..."
rm -rf "$WEB_DIST"
mkdir -p "$WEB_DIST"
cp -R "$ROOT_DIR/dist/." "$WEB_DIST/"

echo "3/3 Ensuring 1024x1024 Sone AppIcon.png..."
if [[ ! -f "$ICON_DST" ]]; then
  if [[ ! -f "$ICON_SRC" ]]; then
    node "$ROOT_DIR/macos/scripts/generate-icon.mjs"
  fi
  cp "$ICON_SRC" "$ICON_DST"
fi

echo ""
echo "Synced Sone iOS assets!"
echo "Open in Xcode: open \"$IOS_DIR/Sone.xcodeproj\""
