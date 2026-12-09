#!/bin/sh
# Rebuilds the bridge for every platform into dist/ (needs Go 1.22+).
set -e
cd "$(dirname "$0")/bridge"
go test ./...
mkdir -p ../dist
build() { CGO_ENABLED=0 GOOS=$1 GOARCH=$2 go build -trimpath -buildvcs=false -ldflags "-s -w" -o "../dist/$3" .; echo "built dist/$3"; }
build windows amd64 vtop-bridge-windows-x64.exe
build windows arm64 vtop-bridge-windows-arm64.exe
build darwin  arm64 vtop-bridge-macos-arm64
build darwin  amd64 vtop-bridge-macos-x64
build linux   amd64 vtop-bridge-linux-x64
cd ../dist && sha256sum vtop-bridge-* > SHA256SUMS.txt
