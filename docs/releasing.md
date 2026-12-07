# Packaging and releasing

Each release must include the npm package, `sheetfed-<version>.tgz`, plus tested Linux x64 and Windows x64 distributions and their inventories. All are attached to the same GitHub release. The npm package has the library and the command line, and no dependencies; it is not on the npm registry. See [decisions 0031](decisions/0031-release-an-npm-package.md), [0032](decisions/0032-self-contained-distributions.md) and [0035](decisions/0035-require-tested-release-distributions.md).

## Install a release

Use Node 26 or later. Install the package from the release, so that npm's lockfile records its hash:

```sh
npm install https://github.com/dmblack/sheetfed/releases/download/2026.12.5-rc.1/sheetfed-2026.12.5-rc.1.tgz
npx sheetfed --version
```

The npm package needs caller-supplied tools and fonts. The platform distributions include Node and the DocBook tools and fonts: unpack one and run `bin/sheetfed` on Linux or `bin/sheetfed.cmd` on Windows. HTML publishing still needs a caller-supplied Chromium. Each release's `manifest.json` records the tested npm environment; each platform's inventory records its bundled versions and operating-system requirements.

## Check a download

Put all the files from a release in one folder, then run:

```sh
sha256sum --check --strict SHA256SUMS
gh attestation verify sheetfed-2026.12.5-rc.1.tgz --repo dmblack/sheetfed
```

The first command checks that the files match the published hashes. The second checks that GitHub's release workflow for this repository signed the package.

| File | Contents |
| --- | --- |
| `sheetfed-<version>.tgz` | The npm package: `src/`, `schema/`, `LICENSE`, `README.md`, `CHANGELOG.md` and `package.json` |
| `sheetfed-<version>-linux-x64.tar.gz` | Self-contained Linux x64 distribution |
| `sheetfed-<version>-win-x64.zip` | Self-contained Windows x64 distribution |
| `sheetfed-<version>-<platform>.cdx.json` | CycloneDX 1.6 inventory for that distribution, identical to its embedded `inventory.json` |
| `distributions.json` | The source commit, tested npm archive hash, and archive and inventory hashes for both platforms |
| `manifest.json` | The commit; the npm test environment; immutable workflow artifact IDs; verified distribution identities; and the size and hash of the other files |
| `sbom.cdx.json` | CycloneDX 1.6 software bill of materials: the package and the hash of every file in it; Node, which runs it; the browsers, DocBook tools and fonts that the caller supplies, which are not included, at the versions it was tested with; and npm and Poppler, which only made and tested it |
| `CHANGELOG.md` | The release's section of the changelog: the commits since the release before it |
| `SHA256SUMS` | Hashes of all the other files |

## Make a package from source

You need Git, Node 26 and npm. You do not need Docker.

```sh
git clone https://github.com/dmblack/sheetfed.git
cd sheetfed
git checkout 2026.12.5-rc.1   # Use the tag you want.
npm run pack
sha256sum dist/sheetfed-*.tgz
```

The version is the tag of the commit, if no files have changed. Otherwise, it is made from the commit, such as `0.0.0-g7ab5300c1234`, with `.dirty` if files have changed. Set `SHEETFED_VERSION` to choose it. `npm run pack` replaces only the packages in `dist/`.

Making the package twice from the same files gave identical bytes. Another version of npm could make other bytes.

## Make the self-contained distributions

Each distribution has Node, Java, FOP, Saxon, Jing, the DocBook XSL stylesheets and schema, and fonts, so that it publishes DocBook with only its declared operating-system prerequisites. See [decision 0032](decisions/0032-self-contained-distributions.md). Both are required release assets; the updated release workflow still needs a complete rehearsal on GitHub.

You need Linux, Node 26, Git, and `tar`, `xz`, `bzip2`, `unzip`, `zip` and `readelf`.

```sh
make distributions
```

This makes the package, then `dist/sheetfed-<version>-linux-x64.tar.gz` and `dist/sheetfed-<version>-win-x64.zip`, each with its inventory, `.cdx.json`. The files that they are made from are listed in [ci/distribution/parts.json](../ci/distribution/parts.json), with their hashes, and are downloaded once to `~/.cache/sheetfed`, or `SHEETFED_CACHE`. What each distribution needs from the operating system is in [ci/distribution/needs.json](../ci/distribution/needs.json).

To check a distribution on the computer it is for, unpack it and run [ci/distribution/check.js](../ci/distribution/check.js) with its own Node:

```sh
sheetfed-<version>-linux-x64/node/bin/node ci/distribution/check.js sheetfed-<version>-linux-x64
```

The Distributions workflow on GitHub makes both and tests each on its own platform, on pull requests to `main` and on pushes to `wip/` branches. The release workflow calls that same workflow with the exact npm archive that passed the release tests, rather than making another package. Platform jobs download the same immutable distribution artifact, check its hashes before extraction, and run the bundled launcher, Node and tools. The Windows full suite also runs the CLI from the packaged application.

Before release assembly, `ci/release/distributions.js` checks both archives against their embedded and external inventories and compares every `app/` file with the tested npm package. Missing, extra or changed files, another version or source commit, and mismatched npm hashes stop assembly. Release-tooling regression tests run on the Linux distribution build host with `node --test ci/release/check-fixtures.js`.

To change a part's version, change its URL, hash and version in `parts.json`, and run the tests with the new distribution.

## Make a release

`make release` and `make tag` do the steps on your computer, like this:

1. Complete the [release checklist](release-checklist.md).
2. On `development`, with no uncommitted changes, run `make release`. It adds a section for the release to the top of `CHANGELOG.md`, from the commits since the last release, shows it, and commits it as `chore: release <version>`. The version is today's next release candidate, such as `2026.12.5-rc.1`. Use `FINAL=1 make release` for today's release, such as `2026.12.5`, or `make release VERSION=<version>` to choose. To see the section first, without changing anything, run `make changelog`.
3. Push `development`, and open a pull request to `main`:

   ```sh
   git push origin development
   gh pr create --base main --head development --title "Release 2026.12.5-rc.1"
   ```

   The pull request runs every test on GitHub, and must pass before it can be merged. Merge it with a merge commit. Pushes to `development` are not tested on GitHub, so run the tests locally first, with `make test` or `make check`.
4. On `main`, run `make tag`. It pulls `main`, checks that no commit came after the release commit, tags the release that is at the top of `CHANGELOG.md`, and asks before pushing the tag. If a commit came after the release commit, its changes are not in the changelog: run `make release` again for a new version.
5. Wait for the release workflow. It checks the tag, makes the package and runs every test, on the source and on the package installed from its file. It builds both distributions from **the package that passed the tests** and requires the Linux and Windows jobs to pass. Assembly rechecks the exact tested artifacts and creates the complete release files. A separate job signs them and creates a draft, with the release's section of `CHANGELOG.md` as its notes. Only that job can write releases, and it runs no project code.
6. Download the files from the draft, check them as above, and test the npm package and each platform distribution on clean machines with their declared prerequisites.
7. Publish the draft on GitHub. Tags with a suffix, such as `-rc.1`, are marked as pre-releases.

Release tags cannot be moved or deleted. If something is wrong, delete the draft, fix the problem and make a new release, such as `-rc.2`.

## The changelog

`CHANGELOG.md` has a section for each release, newest first. It lists every commit since the release before it, with a link, and starts with any breaking changes, from `!` or `BREAKING CHANGE:` in a commit. Merges and release commits are left out.

- A release candidate, such as `2026.12.5-rc.2`, lists the commits since the last tag, such as `2026.12.5-rc.1`.
- A release, such as `2026.12.5`, lists the commits since the last release that was not a candidate, so it rolls up its candidates.
- The first release lists every commit.

The commit messages are the changelog, so write them for the people who use Sheetfed.
