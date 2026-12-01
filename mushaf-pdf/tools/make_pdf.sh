#!/usr/bin/env bash
# Rebuild the mushaf PDFs from scratch:
#   1. bundle the standalone fork of the digitalkhatt.org renderer,
#   2. let headless Chromium lay out all 604 pages and capture them,
#   3. render the sura-header frame to vector PDF with Chromium,
#   4. write the source pages, then assemble and verify the two reader editions.
#
# Needs: node >= 20 with Playwright's Chromium, python >= 3.10 with
# tools/requirements.txt installed.
#
# Usage: tools/make_pdf.sh [--live]     --live captures https://digitalkhatt.org itself
#                                       instead of the local fork (same output).
set -euo pipefail
cd "$(dirname "$0")/.."
BUILD=build
mkdir -p "$BUILD/source" out
npm ci
npx playwright install --only-shell chromium

if [[ "${1:-}" == "--live" ]]; then
  node tools/capture.mjs --target upstream --url https://digitalkhatt.org --out "$BUILD/capture" --no-shots
else
  npm run build:fork
  node tools/capture.mjs --target fork --root fork/dist --out "$BUILD/capture" --no-shots
fi

node tools/make_frame.mjs upstream/ClientApp/src/assets/ayaframe.svg "$BUILD/frame.pdf"

COMMON=(--capture "$BUILD/capture" --fonts upstream/ClientApp/src/assets/fonts
        --frame "$BUILD/frame.pdf" --meta data/mushaf-meta.json)
build_book() {
  local suffix="$1"
  shift
  local book="quran-madinah-digitalkhatt${suffix}.pdf"
  local source="$BUILD/source/$book"
  python3 tools/build_pdf.py "${COMMON[@]}" "$@" --out "$source" --report "$BUILD/report${suffix}.json"
  python3 tools/build_edition.py "$source" "out/$book" "$@"
  python3 tools/verify_edition.py "$source" "out/$book"
}
build_book ""
build_book "-black" --mono
ls -la out/
