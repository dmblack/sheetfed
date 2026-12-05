#!/bin/sh
# Tests the source and the binary with both browsers and the DocBook tools. Any failure stops the script.
set -eu

echo "node $(node --version)"
dpkg-query -W chromium chromium-headless-shell fonts-dejavu-core fonts-dejavu-extra fonts-freefont-ttf fonts-liberation \
  default-jre-headless docbook-xsl-ns docbook5-xml fop jing libsaxonhe-java
export FOP_TOOLS=ci/tools.json

npm run build
for browser in /usr/bin/chromium /usr/bin/chromium-headless-shell; do
  echo "== source with $browser"
  BROWSER="$browser" node --test --test-timeout=30000
  echo "== binary with $browser"
  SHEETFED=dist/sheetfed BROWSER="$browser" node --test --test-timeout=30000 test/cli.test.js
done
sha256sum dist/sheetfed
