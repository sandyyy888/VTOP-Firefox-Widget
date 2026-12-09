#!/bin/sh
# Assembles the Chrome/Edge version of the extension into $1 (default build/chrome):
# the shared extension/ source with chrome/manifest.json instead of the Firefox one.
set -e
ROOT=$(cd "$(dirname "$0")" && pwd)
OUT=${1:-"$ROOT/build/chrome"}
rm -rf "$OUT"
mkdir -p "$OUT"
cp -r "$ROOT/extension/." "$OUT/"
rm -f "$OUT/background.html"
cp "$ROOT/chrome/manifest.json" "$OUT/manifest.json"
cp -r "$ROOT/chrome/src/." "$OUT/src/"
cp -r "$ROOT/chrome/pages/." "$OUT/pages/"
echo "built $OUT"
