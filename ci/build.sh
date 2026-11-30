#!/bin/sh
# Builds dist/sheetfed for this Linux machine. Needs strip, from binutils.
set -eu

rm -rf dist
mkdir dist
node_modules/.bin/esbuild src/cli.js --bundle --platform=node --format=esm --outfile=dist/cli.mjs

# Strip Node before adding our code. Stripping the finished binary breaks it.
cp "$(node -p process.execPath)" dist/node
strip dist/node
node --build-sea sea.json
rm dist/node

# The binary contains Node, so both licences must be shipped with it.
cp LICENSE dist/LICENSE
cp "$(dirname "$(dirname "$(node -p process.execPath)")")/LICENSE" dist/LICENSE-node.txt
