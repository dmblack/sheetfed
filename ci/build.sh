#!/bin/sh
# Builds dist/sheetfed for this Linux machine. Needs strip, from binutils.
set -eu

# Use the Git tag as the version, or the commit if there is no tag. "-dirty" means files have changed.
VERSION="${SHEETFED_VERSION:-$(git describe --tags --always --abbrev=12 --dirty 2>/dev/null || echo development)}"
case "$VERSION" in
  *[!A-Za-z0-9._-]*) echo "The version is not valid: $VERSION" >&2; exit 1 ;;
esac

rm -rf dist
mkdir dist
node_modules/.bin/esbuild src/cli.js --bundle --platform=node --format=esm \
  --define:SHEETFED_VERSION="\"$VERSION\"" --outfile=dist/cli.mjs

# Strip Node before adding our code. Stripping the finished binary breaks it.
cp "$(node -p process.execPath)" dist/node
strip dist/node
node --build-sea sea.json
rm dist/node

# The binary contains Node, so both licences must be shipped with it.
cp LICENSE dist/LICENSE
cp "$(dirname "$(dirname "$(node -p process.execPath)")")/LICENSE" dist/LICENSE-node.txt
