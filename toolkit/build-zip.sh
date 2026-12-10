#!/usr/bin/env bash
# Builds dist/practitioner-agent-toolkit.zip from this folder and prints its sha256.
# The zip holds data/, prompts/, EXPECTED.md and README.md under one top folder.
# File times, order and modes are fixed, so the same files always give the same sha256.
# Test data only; nothing is sent to the IRS.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
repo="$(cd "$here/.." && pwd)"
name="practitioner-agent-toolkit"
out="$repo/dist/$name.zip"

command -v zip >/dev/null || { echo "build-zip.sh: the zip command is not installed" >&2; exit 1; }

for f in README.md EXPECTED.md data prompts; do
  [ -e "$here/$f" ] || { echo "build-zip.sh: missing $f" >&2; exit 1; }
done

stage="$(mktemp -d)"
trap 'rm -rf "$stage"' EXIT
mkdir -p "$stage/$name"
cp -R "$here/data" "$here/prompts" "$here/README.md" "$here/EXPECTED.md" "$stage/$name/"
find "$stage/$name" -name '.DS_Store' -delete
find "$stage/$name" -type d -exec chmod 755 {} +
find "$stage/$name" -type f -exec chmod 644 {} +
find "$stage/$name" -exec touch -t 202001010000 {} +

mkdir -p "$repo/dist"
rm -f "$out"
( cd "$stage" && find "$name" -type f | LC_ALL=C sort | TZ=UTC zip -X -D -q "$out" -@ )

echo "Built $out"
unzip -Z1 "$out" | sed 's/^/  /'
if command -v shasum >/dev/null; then shasum -a 256 "$out"; else sha256sum "$out"; fi
