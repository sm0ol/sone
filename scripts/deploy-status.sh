#!/usr/bin/env bash
set -euo pipefail

# Checks Sone deployment health across all surfaces:
#   - Git local vs origin/main
#   - GitHub Actions CI, Cloudflare Pages, and Xcode Cloud checks for HEAD/main
#   - Live https://sone.audio edge HTTP + Cache-Control headers
#   - Local iOS WebDist & macOS Sone.app freshness
#
# Usage: pnpm deploy:status [git-ref]

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT_DIR"

REPO="${SONE_GH_REPO:-sm0ol/sone}"
SITE_URL="${SONE_SITE_URL:-https://sone.audio}"
REF="${1:-origin/main}"

echo "================================================================"
echo "  Sone Deploy Status"
echo "================================================================"

# 1. Git state
BRANCH="$(git rev-parse --abbrev-ref HEAD)"
LOCAL_SHA="$(git rev-parse --short HEAD)"
REMOTE_SHA="$(git rev-parse --short origin/main 2>/dev/null || echo 'unknown')"
DIRTY_COUNT="$(git status --porcelain | wc -l | tr -d ' ')"
TARGET_SHA="$(git rev-parse "$REF" 2>/dev/null || git rev-parse HEAD)"
TARGET_SHORT="$(git rev-parse --short "$TARGET_SHA")"
TARGET_SUBJECT="$(git log -1 --format='%s' "$TARGET_SHA")"

echo ""
echo "Git"
echo "  Branch:      $BRANCH (local $LOCAL_SHA | origin/main $REMOTE_SHA | dirty files: $DIRTY_COUNT)"
echo "  Inspecting:  $TARGET_SHORT — $TARGET_SUBJECT"

# 2. Remote checks via GitHub API (Cloudflare Pages, Xcode Cloud, GitHub CI)
echo ""
echo "Remote Pipelines ($REPO @ $TARGET_SHORT)"
if command -v gh >/dev/null 2>&1; then
  CHECKS_OUT="$(gh api "repos/$REPO/commits/$TARGET_SHA/check-runs" --jq '
    .check_runs
    | sort_by(.name)
    | .[]
    | [
        (if .status != "completed" then "◔"
         elif .conclusion == "success" then "✓"
         elif .conclusion == "skipped" or .conclusion == "neutral" then "–"
         else "✗" end),
        .name,
        (.conclusion // .status),
        (.html_url // "")
      ]
    | "  \(.[0]) \(.[1]) [\(.[2])]\n      \(.[3])"
  ' 2>/dev/null || true)"

  if [[ -n "$CHECKS_OUT" ]]; then
    echo "$CHECKS_OUT"
  else
    echo "  (No check runs reported yet for $TARGET_SHORT)"
  fi

  STATUS_OUT="$(gh api "repos/$REPO/commits/$TARGET_SHA/status" --jq '
    .statuses[]
    | [
        (if .state == "success" then "✓"
         elif .state == "pending" then "◔"
         else "✗" end),
        .context,
        .state,
        (.description // ""),
        (.target_url // "")
      ]
    | "  \(.[0]) \(.[1]) [\(.[2])] \(.[3])\n      \(.[4])"
  ' 2>/dev/null || true)"

  if [[ -n "$STATUS_OUT" ]]; then
    echo "$STATUS_OUT"
  fi
else
  echo "  gh CLI not installed — install with 'brew install gh' for Cloudflare Pages & Xcode Cloud status."
fi

# 3. Live Cloudflare Pages edge probe
echo ""
echo "Live Edge ($SITE_URL)"
check_header() {
  local path="$1"
  local headers status cc cf_cache
  headers="$(curl -sSI --max-time 8 "${SITE_URL}${path}" 2>/dev/null | tr -d '\r' || true)"
  if [[ -z "$headers" ]]; then
    echo "  ✗ ${path} — unreachable"
    return
  fi
  status="$(echo "$headers" | awk 'NR==1 { print $2 }')"
  cc="$(echo "$headers" | awk 'tolower($1)=="cache-control:" { $1=""; sub(/^ /, ""); print; exit }')"
  cf_cache="$(echo "$headers" | awk 'tolower($1)=="cf-cache-status:" { print $2; exit }')"
  printf "  ✓ %-24s HTTP %s | cf:%-7s | %s\n" "$path" "${status:-?}" "${cf_cache:-n/a}" "${cc:-no Cache-Control}"
}

check_header "/"
check_header "/sw.js"
check_header "/samples/manifest.json"
check_header "/samples/atmosphere/rain.mp3"

# 4. Local native bundle status
echo ""
echo "Local Bundles"
show_bundle() {
  local label="$1"
  local path="$2"
  if [[ -e "$path" ]]; then
    local size mtime
    size="$(du -sh "$path" | awk '{print $1}')"
    mtime="$(stat -f '%Sm' -t '%Y-%m-%d %H:%M' "$path")"
    printf "  ✓ %-24s %6s  (updated %s)\n" "$label" "$size" "$mtime"
  else
    printf "  – %-24s not built\n" "$label"
  fi
}

show_bundle "dist/" "$ROOT_DIR/dist"
show_bundle "ios/Sone/WebDist/" "$ROOT_DIR/ios/Sone/WebDist"
show_bundle "dist-mac/Sone.app" "$ROOT_DIR/dist-mac/Sone.app"
show_bundle "/Applications/Sone.app" "/Applications/Sone.app"

if pgrep -x Sone >/dev/null 2>&1; then
  RUNNING_PATH="$(ps -o comm= -p "$(pgrep -x Sone | head -n 1)" 2>/dev/null || echo 'Sone')"
  echo "  ● macOS Sone.app running ($RUNNING_PATH)"
else
  echo "  ○ macOS Sone.app not running"
fi
echo ""
