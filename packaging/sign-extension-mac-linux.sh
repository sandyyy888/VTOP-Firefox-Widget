#!/bin/sh
# Signs the VTOP Widget extension for your own Firefox (unlisted: nobody else sees it).
# Needs Node.js (https://nodejs.org) and free API keys from
# https://addons.mozilla.org/developers/addon/api/key/
set -e
cd "$(dirname "$0")"
command -v npx >/dev/null || { echo "Node.js is not installed. Install it from https://nodejs.org and run this again."; exit 1; }
echo "Get your keys at https://addons.mozilla.org/developers/addon/api/key/"
printf 'Paste "JWT issuer" (looks like user:12345678:123): '; read -r WEB_EXT_API_KEY
printf 'Paste "JWT secret": '; stty -echo 2>/dev/null || true; read -r WEB_EXT_API_SECRET; stty echo 2>/dev/null || true; echo
export WEB_EXT_API_KEY WEB_EXT_API_SECRET
npx --yes web-ext@10 sign --source-dir extension --channel unlisted --artifacts-dir signed
XPI=$(ls -t signed/*.xpi | head -1)
echo "Signed: $PWD/$XPI"
echo "Drag that file onto a Firefox window and click \"Add\"."
