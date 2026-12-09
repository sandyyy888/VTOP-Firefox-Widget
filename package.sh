#!/bin/sh
# Builds release/VTOP-Widget-<version>.zip: bridge binaries, the Chrome/Edge
# extension folder, the Firefox extension (source + unsigned .xpi) with signing
# scripts, and START-HERE.txt.
set -e
ROOT=$(cd "$(dirname "$0")" && pwd)
VER=$(sed -n 's/.*"version": *"\([^"]*\)".*/\1/p' "$ROOT/extension/manifest.json" | head -1)
NAME="VTOP-Widget-$VER"
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
OUT="$WORK/$NAME"
"$ROOT/build.sh"
CH="$OUT/Step 3 - Chrome or Edge (no signing)"
FF="$OUT/Step 3 - Firefox (needs signing)"
mkdir -p "$OUT/Step 2 - Bridge" "$CH" "$FF"
cp "$ROOT/packaging/START-HERE.txt" "$OUT/"
cp "$ROOT"/dist/vtop-bridge-* "$ROOT/dist/SHA256SUMS.txt" "$OUT/Step 2 - Bridge/"
"$ROOT/build-chrome.sh" "$CH/VTOP Widget" >/dev/null
cp -r "$ROOT/extension" "$FF/extension"
cp "$ROOT/packaging/sign-extension-windows.bat" "$ROOT/packaging/sign-extension-mac-linux.sh" "$FF/"
(cd "$ROOT/extension" && zip -qr -X "$FF/vtop-widget-$VER-unsigned.xpi" . -x '.*')
mkdir -p "$ROOT/release"
rm -f "$ROOT/release/$NAME.zip"
(cd "$WORK" && zip -qr -X "$ROOT/release/$NAME.zip" "$NAME")
echo "built release/$NAME.zip"
