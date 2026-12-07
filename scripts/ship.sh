#!/usr/bin/env bash
set -euo pipefail

# Unified Sone local ship command:
#   1. Builds the web bundle ONCE (pnpm run build)
#   2. Syncs dist/ -> ios/Sone/WebDist/ without rebuilding
#   3. Quits, rebuilds, optionally installs, and relaunches macOS Sone.app without rebuilding web
#   4. Optionally compiles & beams iOS debug app to paired iPhone (--ios-device)
#   5. Optionally pushes main and prints remote deploy status (--push / --status)
#
# Usage:
#   pnpm ship [--install] [--no-relaunch] [--no-mac] [--no-ios-sync] [--ios-device] [--push] [--status]

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT_DIR"

INSTALL_MAC=0
RELAUNCH_MAC=1
BUILD_MAC=1
SYNC_IOS=1
BEAM_IOS=0
PUSH_MAIN=0
SHOW_STATUS=0

for arg in "$@"; do
  case "$arg" in
    --)
      ;;
    --install)
      INSTALL_MAC=1
      ;;
    --no-relaunch)
      RELAUNCH_MAC=0
      ;;
    --no-mac)
      BUILD_MAC=0
      ;;
    --no-ios-sync)
      SYNC_IOS=0
      ;;
    --ios-device|--ios)
      BEAM_IOS=1
      ;;
    --push)
      PUSH_MAIN=1
      SHOW_STATUS=1
      ;;
    --status)
      SHOW_STATUS=1
      ;;
    -h|--help)
      cat <<'EOF'
Usage: pnpm ship [options]

Options:
  --install      Also install macOS Sone.app to /Applications/Sone.app
  --no-relaunch  Do not auto-launch macOS Sone.app after building
  --no-mac       Skip macOS Sone.app build
  --no-ios-sync  Skip syncing dist/ -> ios/Sone/WebDist/
  --ios-device   Also build and wirelessly install iOS app on paired iPhone
  --push         Push current main branch to origin and check deploy status
  --status       Print remote & local deploy status after shipping
EOF
      exit 0
      ;;
    *)
      echo "Unknown option: $arg" >&2
      exit 1
      ;;
  esac
done

echo "==> [1/3] Building Sone web engine once (pnpm run build)..."
pnpm run build

if [[ "$SYNC_IOS" -eq 1 ]]; then
  echo ""
  echo "==> [2/3] Syncing iOS WebDist (--skip-build)..."
  bash "$ROOT_DIR/ios/scripts/sync-web.sh" --skip-build
else
  echo ""
  echo "==> [2/3] Skipping iOS WebDist sync (--no-ios-sync)"
fi

if [[ "$BUILD_MAC" -eq 1 ]]; then
  echo ""
  echo "==> [3/3] Building macOS Sone.app (--skip-build)..."
  MAC_ARGS=(--skip-build)
  if [[ "$INSTALL_MAC" -eq 1 ]]; then
    MAC_ARGS+=(--install)
  fi
  if [[ "$RELAUNCH_MAC" -eq 1 ]]; then
    MAC_ARGS+=(--relaunch)
  fi
  bash "$ROOT_DIR/macos/scripts/build-app.sh" "${MAC_ARGS[@]}"
else
  echo ""
  echo "==> [3/3] Skipping macOS Sone.app build (--no-mac)"
fi

if [[ "$BEAM_IOS" -eq 1 ]]; then
  echo ""
  echo "==> [iOS] Building & beaming Sone Focus to paired iPhone..."
  DEV_DIR="${DEVELOPER_DIR:-/Applications/Xcode.app/Contents/Developer}"
  DERIVED_DATA="/tmp/sone-ios-dd"
  DEVICE_ID="${SONE_IOS_DEVICE_ID:-}"

  if [[ -z "$DEVICE_ID" ]]; then
    DEVICE_ID="$(DEVELOPER_DIR="$DEV_DIR" xcrun devicectl list devices 2>/dev/null \
      | awk '/available|connected/ && /iPhone/ { for (i=1; i<=NF; i++) if ($i ~ /^[0-9A-Fa-f-]{20,}$/) { print $i; exit } }' || true)"
  fi

  if [[ -z "$DEVICE_ID" ]]; then
    echo "Error: No paired iPhone found via devicectl. Set SONE_IOS_DEVICE_ID=<udid> or wake your iPhone." >&2
    exit 1
  fi

  DEVELOPER_DIR="$DEV_DIR" xcodebuild \
    -project "$ROOT_DIR/ios/Sone.xcodeproj" \
    -scheme Sone \
    -configuration Debug \
    -destination 'generic/platform=iOS' \
    -derivedDataPath "$DERIVED_DATA" \
    -allowProvisioningUpdates \
    build | tail -n 20

  IOS_APP="$DERIVED_DATA/Build/Products/Debug-iphoneos/Sone.app"
  echo "Installing $IOS_APP -> device $DEVICE_ID..."
  DEVELOPER_DIR="$DEV_DIR" xcrun devicectl device install app --device "$DEVICE_ID" "$IOS_APP"
  DEVELOPER_DIR="$DEV_DIR" xcrun devicectl device process launch --device "$DEVICE_ID" dev.srob.sone.ios || \
    echo "Installed! Unlock iPhone to launch Sone Focus."
fi

if [[ "$PUSH_MAIN" -eq 1 ]]; then
  echo ""
  echo "==> Pushing main to origin (triggers Cloudflare Pages + Xcode Cloud + CI)..."
  git push origin main
fi

if [[ "$SHOW_STATUS" -eq 1 ]]; then
  echo ""
  bash "$ROOT_DIR/scripts/deploy-status.sh"
fi

echo ""
echo "Ship complete."
