#!/bin/sh
# The two steps of a release that run on a person's computer. See docs/releasing.md.
#
#   release.sh prepare [version]  On development: adds the release's section to CHANGELOG.md, with the commits
#                                 since the last release, and commits it. The version is today's next release
#                                 candidate, such as 2026.12.5-rc.1, unless it is given. FINAL=1 makes it today's
#                                 release, such as 2026.12.5.
#   release.sh tag                On main, after the pull request is merged: tags the release in CHANGELOG.md and,
#                                 after asking, pushes the tag, which starts the release workflow.
set -eu

stop() {
  printf '%s\n' "$1" >&2
  exit 1
}

clean() {
  [ -z "$(git status --porcelain)" ] || stop "Commit or stash your changes first:
$(git status --short)"
}

on() {
  [ "$(git symbolic-ref --short -q HEAD || true)" = "$1" ] || stop "Run this on $1."
}

case "${1:-}" in
  prepare)
    on development
    clean
    git fetch --quiet --tags origin
    if [ -n "${2:-}" ]; then
      version="$2"
    elif [ "${FINAL:-}" = 1 ]; then
      version="$(node ci/release/changelog.js next --final)"
    else
      version="$(node ci/release/changelog.js next)"
    fi
    [ -z "$(git tag --list "$version")" ] || stop "The tag $version already exists."
    node ci/release/changelog.js add "$version"
    echo "Added $version to CHANGELOG.md:"
    echo
    node ci/release/changelog.js extract "$version"
    echo
    git add CHANGELOG.md
    git commit --quiet -m "chore: release $version"
    echo "Committed \"chore: release $version\". Next:"
    echo "  git push origin development"
    echo "  gh pr create --base main --head development --title \"Release $version\""
    echo "Merge the pull request with a merge commit once its checks pass, then run: make tag"
    ;;
  tag)
    on main
    clean
    git pull --quiet --ff-only origin main
    git fetch --quiet --tags origin
    version="$(node ci/release/changelog.js latest)"
    [ -n "$version" ] || stop "CHANGELOG.md has no release. Run make release on development first."
    [ -z "$(git tag --list "$version")" ] || stop "The tag $version already exists, so there is no release to tag. Run make release on development first."
    commit="$(git log -1 --format=%H --fixed-strings --grep="chore: release $version" HEAD)"
    [ -n "$commit" ] || stop "main does not have the commit \"chore: release $version\"."
    later="$(git log --no-merges --format='%h %s' "$commit..HEAD")"
    [ -z "$later" ] || stop "These commits came after the release commit, so they are not in its changelog:
$later
Run make release again for a new version."
    git tag -a "$version" -m "Sheetfed $version"
    echo "Tagged $version on $(git rev-parse --short HEAD). The tag cannot be moved or deleted once it is pushed."
    printf 'Push the tag and start the release workflow? [y/N] '
    read -r answer
    case "$answer" in
      y | Y) git push origin "$version" ;;
      *) echo "Not pushed. To push it later: git push origin $version" ;;
    esac
    ;;
  *)
    stop 'Usage: release.sh prepare [version] | tag'
    ;;
esac
