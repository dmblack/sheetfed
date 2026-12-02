#!/bin/sh
# Checks a release tag. It must be a real date, such as 2026.12.01, with an optional suffix, such as -rc1.
# Its commit must be on main.
set -eu

tag="${1:?Usage: check-tag.sh <tag>}"
if ! printf '%s\n' "$tag" | grep -qxE '20[0-9]{2}\.[0-9]{2}\.[0-9]{2}(-[a-z0-9]+)?'; then
  echo "The tag must look like 2026.12.01 or 2026.12.01-rc1, not: $tag" >&2
  exit 1
fi
day="$(printf '%s' "${tag%%-*}" | tr . -)"
if [ "$(date -d "$day" +%F 2>/dev/null)" != "$day" ]; then
  echo "The tag does not contain a real date: $tag" >&2
  exit 1
fi
if ! git merge-base --is-ancestor "refs/tags/$tag^{commit}" refs/remotes/origin/main; then
  echo "The tag's commit is not on main: $tag" >&2
  exit 1
fi
echo "Tag $tag is valid"
