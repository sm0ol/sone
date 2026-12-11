#!/usr/bin/env bash
set -euo pipefail

# Builds a Universal (Apple Silicon + Intel), Developer ID–signed, Apple-notarized,
# stapled Sone.app + Sone.dmg installer ready for public distribution with zero Gatekeeper warnings.
#
# One-time prerequisites:
#   1. Xcode -> Settings -> Accounts -> Manage Certificates -> "+" -> Developer ID Application
#   2. xcrun notarytool store-credentials "sone-notary" --apple-id "srob1094@gmail.com" --team-id "W465G7VFMX" --password "<app-specific-password>"

ROOT_DIR="$(cd "$(dirname "$0")/../.." && pwd)"
MACOS_DIR="$ROOT_DIR/macos"
DIST_WEB="$ROOT_DIR/dist"
OUT_DIR="$ROOT_DIR/dist-mac"
APP_BUNDLE="$OUT_DIR/Sone.app"
DMG_STAGING="$OUT_DIR/dmg-staging"
DMG_OUT="$OUT_DIR/Sone.dmg"
NOTARY_PROFILE="${SONE_NOTARY_PROFILE:-sone-notary}"
DEV_DIR="${DEVELOPER_DIR:-/Applications/Xcode.app/Contents/Developer}"

SIGN_IDENTITY="${SONE_SIGN_IDENTITY:-$(security find-identity -v -p codesigning | awk -F'"' '/Developer ID Application:/ { print $2; exit }')}"
if [[ -z "$SIGN_IDENTITY" ]]; then
  echo "ERROR: No 'Developer ID Application' certificate found in Keychain."
  echo "Create one in Xcode -> Settings (Cmd+,) -> Accounts -> Manage Certificates -> + -> Developer ID Application."
  exit 1
fi

echo "Using signing identity: $SIGN_IDENTITY"

echo "1/6 Building Sone web engine (dist/)..."
cd "$ROOT_DIR"
pnpm run build

if [[ ! -f "$MACOS_DIR/Resources/Sone.icns" ]]; then
  echo "Generating Sone.icns app icon..."
  node "$MACOS_DIR/scripts/generate-icon.mjs"
fi

echo "2/6 Compiling Universal Swift 6 binary (arm64 + x86_64 release)..."
cd "$MACOS_DIR"
DEVELOPER_DIR="$DEV_DIR" swift build -c release --arch arm64 --arch x86_64
BIN_PATH="$MACOS_DIR/.build/apple/Products/Release/Sone"
if [[ ! -f "$BIN_PATH" ]]; then
  BIN_PATH="$(DEVELOPER_DIR="$DEV_DIR" swift build -c release --show-bin-path)/Sone"
fi

echo "3/6 Assembling $APP_BUNDLE..."
rm -rf "$APP_BUNDLE" "$DMG_STAGING" "$DMG_OUT"
mkdir -p "$APP_BUNDLE/Contents/MacOS" "$APP_BUNDLE/Contents/Resources/web"
cp "$BIN_PATH" "$APP_BUNDLE/Contents/MacOS/Sone"
chmod +x "$APP_BUNDLE/Contents/MacOS/Sone"
cp "$MACOS_DIR/Resources/Info.plist" "$APP_BUNDLE/Contents/Info.plist"
cp "$MACOS_DIR/Resources/Sone.icns" "$APP_BUNDLE/Contents/Resources/Sone.icns"
cp -R "$DIST_WEB/." "$APP_BUNDLE/Contents/Resources/web/"
rm -rf "$APP_BUNDLE/Contents/Resources/web/og"
rm -f "$APP_BUNDLE/Contents/Resources/web/sw.js" "$APP_BUNDLE/Contents/Resources/web/workbox-"*.js \
  "$APP_BUNDLE/Contents/Resources/web/_routes.json" "$APP_BUNDLE/Contents/Resources/web/_headers"
printf 'APPL????' > "$APP_BUNDLE/Contents/PkgInfo"

echo "4/6 Signing Sone.app with Hardened Runtime + secure timestamp..."
codesign --force --deep --options runtime --timestamp \
  --sign "$SIGN_IDENTITY" \
  "$APP_BUNDLE"
codesign --verify --deep --strict --verbose=2 "$APP_BUNDLE"

echo "5/6 Packaging & signing Four-Skies $DMG_OUT..."
bash "$MACOS_DIR/scripts/package-dmg.sh"
codesign --force --timestamp --sign "$SIGN_IDENTITY" "$DMG_OUT"

echo "6/6 Submitting $DMG_OUT to Apple Notary Service (profile: $NOTARY_PROFILE)..."
DEVELOPER_DIR="$DEV_DIR" xcrun notarytool submit "$DMG_OUT" \
  --keychain-profile "$NOTARY_PROFILE" \
  --wait

echo "Stapling notarization ticket to Sone.dmg and Sone.app..."
DEVELOPER_DIR="$DEV_DIR" xcrun stapler staple "$DMG_OUT"
DEVELOPER_DIR="$DEV_DIR" xcrun stapler staple "$APP_BUNDLE"

echo "Verifying Gatekeeper acceptance..."
spctl --assess --type execute --verbose=2 "$APP_BUNDLE"

echo ""
echo "Notarized macOS release ready:"
ls -lh "$DMG_OUT"
