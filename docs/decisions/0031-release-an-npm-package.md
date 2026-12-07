# 0031: Release an npm package, not a binary

- **Status:** Accepted; Implemented (package, tests and release workflow). The release workflow has not run on GitHub yet
- **Date:** 2026-12-05
- **Replaces:** the binary in [decision 0010](0010-node-and-single-binary.md), and the release contents in [decision 0012](0012-build-release-and-update.md). Changes the version format in [decision 0018](0018-date-versions.md).

## Context

Sheetfed released a Node binary ([decision 0010](0010-node-and-single-binary.md)), so that users did not need Node. The binary is 117 MB, and almost all of it is Node. Sheetfed's own code is about 0.6 MB, and it has no npm dependencies.

The first caller uses Sheetfed as a library, through `publishWithLayout`, and runs Node already. It took Sheetfed from a checkout of the source, which has no version, hashes or signature. The DocBook route also needs Java, FOP and the other tools, so a user cannot run it without installing other things anyway.

## Decision

Each release is an npm package, `sheetfed-<version>.tgz`, attached to the GitHub release. There is no binary for now.

- The package has `src/`, `LICENSE`, `README.md` and `package.json`, and no dependencies. It is about 0.1 MB.
- It has the library and the command line. Installed, the command is `node_modules/.bin/sheetfed`, or `npx sheetfed`.
- Install it from the release, so that npm's lockfile records its hash:

  ```sh
  npm install https://github.com/dmblack/sheetfed/releases/download/2026.12.5-rc.1/sheetfed-2026.12.5-rc.1.tgz
  ```

- It is not published to the npm registry. `package.json` stays `private`, so that it cannot be published by mistake. The same file can be published there later.
- `ci/pack.sh` makes the package. The release's tests run on the source, then on the package installed from its file without the network: the library's entry points and the command-line tests with both browsers. The release uses the package that passed, with its hash in `SHA256SUMS` and signed build provenance, as before.
- `CHANGELOG.md`, in the repository and the package, has a section for each release, made by `make release` from the commits since the release before it: for a pre-release, since the last tag, and for other releases, since the last release that was not a pre-release, so a release rolls up its pre-releases. Breaking changes, from `!` or `BREAKING CHANGE:` in a commit, come first. The release's section is its notes on GitHub. The release stops if `CHANGELOG.md` has no section for it.
- `manifest.json` records Node, npm and Java, and the Debian versions of the browsers, the DocBook tools and the fonts that the package was tested with.
- `sbom.cdx.json` covers Sheetfed's whole surface: the package and the SHA-256 hash of each file in it; Node 26 or later, which is required; the browsers, DocBook tools and fonts that the caller supplies, as optional components that are not included, at the Debian versions that the release was tested with; and npm, Poppler and the test fonts, as excluded components that only made and tested it. Its serial number is made from the package's hash, so the same package gives the same SBOM.

### Versions

The tag is the package's version, so it must be one that npm accepts: a date without leading zeros, such as `2026.12.5`, with an optional pre-release suffix, such as `2026.12.5-rc.1`. The release workflow refuses other tags, dates that do not exist and tags that are not on `main`, as before.

A checkout of the source has the version `0.0.0-development`, and says `development`. A package made from a commit that is not a release has the commit, such as `0.0.0-g7ab5300c1234`, with `.dirty` if files had changed.

## Evidence

- The package of the source at this decision was 92 kB with 28 files. Making it twice gave identical bytes.
- Installed from its file without the network, the package's command line passed all 11 command-line tests, and its four entry points loaded.
- The rehearsal's SBOM listed all 29 files of the package and 15 other components, and was valid under the CycloneDX 1.6 schema, which refused a copy with a wrong scope.
- In a rehearsal with a scratch repository as `origin`, `make release` and `make tag` made and pushed `2026.12.5-rc.1`, and the tag check accepted it. The next candidate listed only the one commit since then. `make tag` refused a commit made after the release commit, and a final release rolled up every commit since the last final release.

## Consequences

- Users need Node 26 or later. A program in Electron that imports Sheetfed needs an Electron whose Node is 26 or later, or must run Sheetfed in a Node 26 process of its own.
- `NODE_OPTIONS` and the user's Node can load code into Sheetfed. The binary ignored `NODE_OPTIONS`.
- Node security fixes no longer need a new Sheetfed release.
- The binary can come back later as another file in the same release, from the same tested source.
