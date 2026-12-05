#!/bin/sh
# Tests the source, then the npm package installed from its tarball, with both browsers and the DocBook tools.
# Any failure stops the script. It prints the package's hash only after every test has passed.
set -eu

echo "node $(node --version), npm $(npm --version)"
dpkg-query -W chromium chromium-headless-shell fonts-dejavu-core fonts-dejavu-extra fonts-freefont-ttf fonts-liberation \
  default-jre-headless docbook-xsl-ns docbook5-xml fop jing libsaxonhe-java
export FOP_TOOLS=ci/tools.json

package="$(sh ci/pack.sh)"
# Install the package as a user would, without the network: it has no dependencies.
installed="$(mktemp -d "${TMPDIR:-/tmp}/sheetfed-installed-XXXXXX")"
trap 'rm -rf "$installed"' EXIT INT TERM
npm install --prefix "$installed" --offline --no-audit --no-fund --ignore-scripts "$PWD/$package" >/dev/null
(cd "$installed" && node --input-type=module -e "
  const { publish, publishWithLayout } = await import('sheetfed')
  const { fop } = await import('sheetfed/fop')
  const { chromium } = await import('sheetfed/chromium')
  const { createMarkings } = await import('sheetfed/markings')
  for (const value of [publish, publishWithLayout, fop, chromium, createMarkings]) if (typeof value !== 'function') process.exit(1)")

for browser in /usr/bin/chromium /usr/bin/chromium-headless-shell; do
  echo "== source with $browser"
  BROWSER="$browser" node --test --test-timeout=30000
  echo "== installed package with $browser"
  SHEETFED="$installed/node_modules/.bin/sheetfed" BROWSER="$browser" node --test --test-timeout=30000 test/cli.test.js
done
sha256sum "$package"
