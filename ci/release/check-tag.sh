#!/bin/sh
# Checks a release tag. It must be a real date without leading zeros, such as 2026.12.5, with an optional
# pre-release suffix, such as -rc.1, so that it is also the npm package's version. Its commit must be on main.
set -eu

tag="${1:?Usage: check-tag.sh <tag>}"
if ! printf '%s\n' "$tag" | grep -qxE '20[0-9]{2}\.(1[0-2]|[1-9])\.(3[01]|[12][0-9]|[1-9])(-[a-z]+\.[1-9][0-9]*)?'; then
  echo "The tag must look like 2026.12.5 or 2026.12.5-rc.1, not: $tag" >&2
  exit 1
fi
date="${tag%%-*}"
year="${date%%.*}"
rest="${date#*.}"
month="${rest%%.*}"
day="${rest#*.}"
iso="$(printf '%s-%02d-%02d' "$year" "$month" "$day")"
if [ "$(date -d "$iso" +%F 2>/dev/null)" != "$iso" ]; then
  echo "The tag does not contain a real date: $tag" >&2
  exit 1
fi
if ! git merge-base --is-ancestor "refs/tags/$tag^{commit}" refs/remotes/origin/main; then
  echo "The tag's commit is not on main: $tag" >&2
  exit 1
fi
echo "Tag $tag is valid"
