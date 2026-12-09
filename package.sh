#!/bin/sh
# Builds release/VTOP-Widget-<version>.zip: bridge binaries, the extension
# (source + unsigned .xpi), signing scripts and START-HERE.txt.
set -e
ROOT=$(cd "$(dirname "$0")" && pwd)
VER=$(sed -n 's/.*"version": *"\([^"]*\)".*/\1/p' "$ROOT/extension/manifest.json" | head -1)
NAME="VTOP-Widget-$VER"
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
OUT="$WORK/$NAME"
"$ROOT/build.sh"
mkdir -p "$OUT/Step 2 - Bridge" "$OUT/Step 3 - Extension"
cp "$ROOT/packaging/START-HERE.txt" "$OUT/"
cp "$ROOT"/dist/vtop-bridge-* "$ROOT/dist/SHA256SUMS.txt" "$OUT/Step 2 - Bridge/"
cp -r "$ROOT/extension" "$OUT/Step 3 - Extension/extension"
cp "$ROOT/packaging/sign-extension-windows.bat" "$ROOT/packaging/sign-extension-mac-linux.sh" "$OUT/Step 3 - Extension/"
(cd "$ROOT/extension" && zip -qr -X "$OUT/Step 3 - Extension/vtop-widget-$VER-unsigned.xpi" . -x '.*')
mkdir -p "$ROOT/release"
rm -f "$ROOT/release/$NAME.zip"
(cd "$WORK" && zip -qr -X "$ROOT/release/$NAME.zip" "$NAME")
echo "built release/$NAME.zip"
