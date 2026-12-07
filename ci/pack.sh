#!/bin/sh
# Makes the npm package dist/sheetfed-<version>.tgz from the files in this folder: src/, schema/, LICENSE, README.md,
# CHANGELOG.md and package.json, with the version set.
#
# The version is SHEETFED_VERSION if it is set, such as 2026.12.5-rc.1 for a release. Otherwise it is the Git tag
# of this commit, if the files have not changed, or else made from the commit, such as 0.0.0-g7ab5300c1234, with
# ".dirty" if files have changed. Without Git, it is 0.0.0-development.
set -eu

if [ -n "${SHEETFED_VERSION:-}" ]; then
  version="$SHEETFED_VERSION"
elif commit="$(git rev-parse --short=12 HEAD 2>/dev/null)"; then
  if git diff --quiet HEAD -- && tag="$(git describe --tags --exact-match 2>/dev/null)"; then
    version="$tag"
  else
    version="0.0.0-g$commit"
    git diff --quiet HEAD -- || version="$version.dirty"
  fi
else
  version=0.0.0-development
fi
# A version that npm accepts, without leading zeros: 2026.12.5, 2026.12.5-rc.1 or 0.0.0-g7ab5300c1234.
if ! printf '%s\n' "$version" | grep -qxE '(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(-[0-9A-Za-z-]+(\.[0-9A-Za-z-]+)*)?'; then
  echo "The version is not valid: $version" >&2
  exit 1
fi

# Only this script's own files in dist/ are replaced, because other files can be kept there.
mkdir -p dist
rm -f dist/sheetfed-*.tgz
staging="$(mktemp -d "${TMPDIR:-/tmp}/sheetfed-pack-XXXXXX")"
trap 'rm -rf "$staging"' EXIT INT TERM
cp -R src schema LICENSE README.md package.json "$staging/"
# The changelog is added by make release, so a package made before the first release has none.
if [ -f CHANGELOG.md ]; then cp CHANGELOG.md "$staging/"; fi
VERSION="$version" FILE="$staging/package.json" node -e '
  const { readFileSync, writeFileSync } = require("node:fs")
  const json = JSON.parse(readFileSync(process.env.FILE, "utf8"))
  writeFileSync(process.env.FILE, `${JSON.stringify({ ...json, version: process.env.VERSION }, null, 2)}\n`)'
npm pack "$staging" --pack-destination dist --silent --ignore-scripts >/dev/null
echo "dist/sheetfed-$version.tgz"
