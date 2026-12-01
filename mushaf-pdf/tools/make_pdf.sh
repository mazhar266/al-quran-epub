#!/usr/bin/env bash
# Rebuild the mushaf PDFs from scratch:
#   1. bundle the standalone fork of the digitalkhatt.org renderer,
#   2. let headless Chromium lay out all 604 pages and capture them,
#   3. render the sura-header frame to vector PDF with Chromium,
#   4. write the PDFs (site colours + all-black companion).
#
# Needs: node >= 20 with Playwright's Chromium, python >= 3.10 with
# tools/requirements.txt installed.
#
# Usage: tools/make_pdf.sh [--live]     --live captures https://digitalkhatt.org itself
#                                       instead of the local fork (same output).
set -euo pipefail
cd "$(dirname "$0")/.."
BUILD=build
mkdir -p "$BUILD" out

if [[ "${1:-}" == "--live" ]]; then
  node tools/capture.mjs --target upstream --url https://digitalkhatt.org --out "$BUILD/capture" --no-shots
else
  npm ci
  npm run build:fork
  node tools/capture.mjs --target fork --root fork/dist --out "$BUILD/capture" --no-shots
fi

node tools/make_frame.mjs upstream/ClientApp/src/assets/ayaframe.svg "$BUILD/frame.pdf"

COMMON=(--capture "$BUILD/capture" --fonts upstream/ClientApp/src/assets/fonts
        --frame "$BUILD/frame.pdf" --meta data/mushaf-meta.json)
python3 tools/build_pdf.py "${COMMON[@]}" --out out/quran-madinah-digitalkhatt.pdf --report "$BUILD/report.json"
python3 tools/build_pdf.py "${COMMON[@]}" --mono --out out/quran-madinah-digitalkhatt-black.pdf --report "$BUILD/report-black.json"
ls -la out/
