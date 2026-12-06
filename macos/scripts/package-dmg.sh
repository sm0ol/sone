#!/usr/bin/env bash
set -euo pipefail

# Packages dist-mac/Sone.app into a styled Four-Skies Acoustic Print macOS DMG installer
# (dist-mac/Sone.dmg) with exact Retina background, circular icon seats, and Applications shortcut.

ROOT_DIR="$(cd "$(dirname "$0")/../.." && pwd)"
MACOS_DIR="$ROOT_DIR/macos"
OUT_DIR="$ROOT_DIR/dist-mac"
APP_BUNDLE="$OUT_DIR/Sone.app"
BG_TIFF="$MACOS_DIR/Resources/dmg-bg.tiff"
DMG_STAGING="$OUT_DIR/dmg-staging"
DMG_RW="$OUT_DIR/Sone-rw.dmg"
DMG_OUT="$OUT_DIR/Sone.dmg"
VOL_NAME="Sone"

if [[ ! -d "$APP_BUNDLE" ]]; then
  echo "Sone.app not found — building first..."
  bash "$MACOS_DIR/scripts/build-app.sh"
fi

if [[ ! -f "$BG_TIFF" ]]; then
  echo "Generating Four-Skies Retina DMG background..."
  node "$MACOS_DIR/scripts/generate-dmg-bg.mjs"
fi

# Clean up any previously mounted Sone installer volume
if [[ -d "/Volumes/$VOL_NAME" ]]; then
  hdiutil detach "/Volumes/$VOL_NAME" -force >/dev/null 2>&1 || true
fi

rm -rf "$DMG_STAGING" "$DMG_RW" "$DMG_OUT"
mkdir -p "$DMG_STAGING/.background"
cp -R "$APP_BUNDLE" "$DMG_STAGING/Sone.app"
ln -s /Applications "$DMG_STAGING/Applications"
cp "$BG_TIFF" "$DMG_STAGING/.background/dmg-bg.tiff"

# Create temporary read-write DMG with comfortable headroom
hdiutil create -volname "$VOL_NAME" -srcfolder "$DMG_STAGING" -fs HFS+ -fsargs "-c c=64,a=16,e=16" -format UDRW -ov "$DMG_RW" >/dev/null
rm -rf "$DMG_STAGING"

# Mount and style Finder window via AppleScript
MOUNT_OUT="$(hdiutil attach -readwrite -noverify -noautoopen "$DMG_RW")"
DEVICE="$(echo "$MOUNT_OUT" | awk '/\/Volumes\// { print $1; exit }')"
MOUNT_DIR="/Volumes/$VOL_NAME"

# Hide .background explicitly & assign Sone volume icon if desired
chflags hidden "$MOUNT_DIR/.background" 2>/dev/null || true

osascript << EOF
tell application "Finder"
  tell disk "$VOL_NAME"
    open
    set current view of container window to icon view
    set toolbar visible of container window to false
    set statusbar visible of container window to false
    set the bounds of container window to {220, 140, 860, 568}
    set viewOptions to the icon view options of container window
    set arrangement of viewOptions to not arranged
    set icon size of viewOptions to 108
    set text size of viewOptions to 12
    set background picture of viewOptions to file ".background:dmg-bg.tiff"
    set position of item "Sone.app" of container window to {160, 188}
    set position of item "Applications" of container window to {480, 188}
    -- Park dotfiles way off-canvas so even users with Show Hidden Files (Cmd+Shift+.) enabled see a clean stage
    try
      set position of item ".background" of container window to {1100, 1100}
    end try
    try
      set position of item ".fseventsd" of container window to {1100, 1250}
    end try
    try
      set position of item ".DS_Store" of container window to {1100, 1400}
    end try
    close
    open
    update without registering applications
    delay 1.2
    close
  end tell
end tell
EOF

sync
hdiutil detach "$DEVICE" >/dev/null 2>&1 || hdiutil detach "$MOUNT_DIR" -force >/dev/null

# Compress to final UDZO DMG
hdiutil convert "$DMG_RW" -format UDZO -imagekey zlib-level=9 -o "$DMG_OUT" >/dev/null
rm -f "$DMG_RW"

echo "Built Four-Skies DMG: $DMG_OUT ($(du -sh "$DMG_OUT" | awk '{print $1}'))"
