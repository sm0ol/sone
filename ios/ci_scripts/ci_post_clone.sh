#!/usr/bin/env bash
set -euo pipefail

# Xcode Cloud post-clone hook: builds the Sone web bundle (dist/) and populates
# ios/Sone/WebDist/ before xcodebuild archives Sone.app for TestFlight / App Store.
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"

REPO_ROOT="${CI_PRIMARY_REPOSITORY_PATH:-$(cd "$(dirname "$0")/../.." && pwd)}"
echo "Sone Xcode Cloud ci_post_clone starting in $REPO_ROOT"

if ! command -v node >/dev/null 2>&1; then
  echo "Installing Node.js via Homebrew..."
  HOMEBREW_NO_AUTO_UPDATE=1 brew install node
fi

if ! command -v pnpm >/dev/null 2>&1; then
  echo "Enabling pnpm..."
  if command -v corepack >/dev/null 2>&1; then
    corepack enable || true
    corepack prepare pnpm@latest --activate || npm install -g pnpm
  else
    npm install -g pnpm
  fi
fi

cd "$REPO_ROOT"
echo "Node: $(node -v) | pnpm: $(pnpm -v)"

echo "Installing web dependencies..."
pnpm install --frozen-lockfile || pnpm install

echo "Building & syncing Sone web engine -> ios/Sone/WebDist/..."
bash "$REPO_ROOT/ios/scripts/sync-web.sh"

echo "Verified ios/Sone/WebDist/ contents:"
ls -la "$REPO_ROOT/ios/Sone/WebDist/"
