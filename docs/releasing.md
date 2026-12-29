# Packaging and releasing

Each release must include the npm package, `sheetfed-<version>.tgz`, plus tested Linux x64 and Windows x64 distributions and their inventories. All are attached to the same GitHub release. The npm package has the library and the command line, and no dependencies; it is not on the npm registry. See [decisions 0031](decisions/0031-release-an-npm-package.md), [0032](decisions/0032-self-contained-distributions.md) and [0035](decisions/0035-require-tested-release-distributions.md).

## Install a release

Use Node 26 or later. Install the package from the release, so that npm's lockfile records its hash:

```sh
# Install the candidate once its reviewed draft has been published.
npm install https://github.com/dmblack/sheetfed/releases/download/2026.12.9-rc.1/sheetfed-2026.12.9-rc.1.tgz
npx sheetfed --version
```

The npm package needs caller-supplied tools and fonts. The platform distributions include Node and the DocBook tools and fonts: unpack one and run `bin/sheetfed` on Linux or `bin/sheetfed.cmd` on Windows. HTML publishing still needs a caller-supplied Chromium; PDF/A publishing requires a separately supplied veraPDF JAR on both platforms. Each release's `manifest.json` records the tested npm environment, including the veraPDF version reported by the tested JAR; each platform's inventory records its bundled versions and operating-system requirements.

## Check a download

Put all the files from a release in one folder, then run:

```sh
# Check every downloaded file, then verify the npm archive's signing workflow.
sha256sum --check --strict SHA256SUMS
gh attestation verify sheetfed-2026.12.9-rc.1.tgz --repo dmblack/sheetfed \
  --signer-workflow dmblack/sheetfed/.github/workflows/release-build.yml
```

The first command checks that the files match the published hashes. The second checks that GitHub signed the package for this repository. The signing workflow is `.github/workflows/release-build.yml`, shared by release tags and rehearsals.

| File | Contents |
| --- | --- |
| `sheetfed-<version>.tgz` | The npm package: `src/`, `schema/`, `LICENSE`, `README.md`, `CHANGELOG.md` and `package.json` |
| `sheetfed-<version>-linux-x64.tar.gz` | Self-contained Linux x64 distribution |
| `sheetfed-<version>-win-x64.zip` | Self-contained Windows x64 distribution |
| `sheetfed-<version>-<platform>.cdx.json` | CycloneDX 1.6 inventory for that distribution, identical to its embedded `inventory.json` |
| `distributions.json` | The source commit, tested npm archive hash, and archive and inventory hashes for both platforms |
| `manifest.json` | The commit; the npm test environment; immutable workflow artifact IDs; verified distribution identities; and the size and hash of the other files |
| `sbom.cdx.json` | CycloneDX 1.6 software bill of materials: the package and the hash of every file in it; Node, which runs it; the browsers, DocBook tools, veraPDF and fonts that the caller supplies, which are not included, at the versions it was tested with; and npm and Poppler, which only made and tested it |
| `CHANGELOG.md` | The release's section of the changelog: the commits since the release before it |
| `SHA256SUMS` | Hashes of all the other files |

## Make a package from source

You need Git, Node 26 and npm. You do not need Docker.

```sh
# Check out the exact release source before making its npm package.
git clone https://github.com/dmblack/sheetfed.git
cd sheetfed
git checkout 2026.12.9-rc.1   # Use the tag you want.
npm run pack
sha256sum dist/sheetfed-*.tgz
```

The version is the tag of the commit, if no files have changed. Otherwise, it is made from the commit, such as `0.0.0-g7ab5300c1234`, with `.dirty` if files have changed. Set `SHEETFED_VERSION` to choose it. `npm run pack` replaces only the packages in `dist/`.

Making the package twice from the same files gave identical bytes. Another version of npm could make other bytes.

## Make the self-contained distributions

Each distribution has Node, Java, FOP, Saxon, Jing, the DocBook XSL stylesheets and schema, and fonts, so that it publishes DocBook with only its declared operating-system prerequisites. See [decision 0032](decisions/0032-self-contained-distributions.md). Both are required release assets.

You need Linux, Node 26, Git, and `tar`, `xz`, `bzip2`, `unzip`, `zip` and `readelf`.

```sh
make distributions
```

This makes the package, then `dist/sheetfed-<version>-linux-x64.tar.gz` and `dist/sheetfed-<version>-win-x64.zip`, each with its inventory, `.cdx.json`. The files that they are made from are listed in [ci/distribution/parts.json](../ci/distribution/parts.json), with their hashes, and are downloaded once to `~/.cache/sheetfed`, or `SHEETFED_CACHE`. What each distribution needs from the operating system is in [ci/distribution/needs.json](../ci/distribution/needs.json).

To check a distribution on the computer it is for, unpack it and run [ci/distribution/check.js](../ci/distribution/check.js) with its own Node:

```sh
sheetfed-<version>-linux-x64/node/bin/node ci/distribution/check.js sheetfed-<version>-linux-x64
```

The Distributions workflow on GitHub makes both and tests each on its own platform, on pull requests to `main` and on pushes to `wip/` branches. Its final `distribution-checks` job succeeds only when the build and both platform jobs succeed. It also runs when an earlier job fails, is skipped or is cancelled, and refuses those results. The `main` ruleset requires that check and CI's `test` check before a merge. The release workflow calls the same distribution workflow with the exact npm archive that passed the release tests, rather than making another package. Platform jobs download the same immutable distribution artifact, check its hashes before extraction, and run the bundled launcher, Node and tools. The Windows full suite also runs the CLI from the packaged application.

Before release assembly, `ci/release/distributions.js` checks both archives against their embedded and external inventories and compares every `app/` file with the tested npm package. Missing, extra or changed files, another version or source commit, and mismatched npm hashes stop assembly. Release-tooling regression tests run on the Linux distribution build host with `node --test ci/release/check-fixtures.js`.

To change a part's version, change its URL, hash and version in `parts.json`, and run the tests with the new distribution.

## Rehearse without a release

A rehearsal tests the npm package, builds and tests both distributions from that exact package, assembles all release files and signs their build provenance. It uses an internal npm version, `0.0.0-rehearsal.<run_id>.<attempt>`, and keeps the results as workflow artifacts. It creates no tag or GitHub release and does not prepare a release candidate. See [decision 0037](decisions/0037-rehearse-releases-and-require-distributions.md).

The existing CI workflow can start the first rehearsal on `development`, before the Release workflow is available for manual dispatch on `main`. Use Bash and a GitHub CLI version that supports [`gh attestation verify`](https://cli.github.com/manual/gh_attestation_verify) and the verification flags below:

```sh
# Start the shared release build through CI, using the source on development.
gh workflow run ci.yml --ref development -f release-rehearsal=true

# Find the new run; use its ID in the verification block below.
gh run list --workflow ci.yml --branch development --event workflow_dispatch

# Stop on any failure; replace the example ID with the chosen rehearsal run.
(
  set -eu
  REHEARSAL_RUN_ID=47747988333
  gh run watch "$REHEARSAL_RUN_ID" --repo dmblack/sheetfed --exit-status

  # Require a successful manual run on development and obtain its exact source commit.
  REHEARSAL_SHA=$(gh run view "$REHEARSAL_RUN_ID" --repo dmblack/sheetfed \
    --json event,headBranch,headSha,status,conclusion --jq '
      if .event == "workflow_dispatch" and .headBranch == "development"
        and .status == "completed" and .conclusion == "success"
      then .headSha else error("Expected a successful manual run on development") end')
  REHEARSAL_REF=refs/heads/development

  # Download into a new folder, then check the complete checksum list.
  mkdir "rehearsal-$REHEARSAL_RUN_ID"
  gh run download "$REHEARSAL_RUN_ID" --repo dmblack/sheetfed \
    --name release --dir "rehearsal-$REHEARSAL_RUN_ID"
  cd "rehearsal-$REHEARSAL_RUN_ID"
  sha256sum --check --strict SHA256SUMS

  # Verify every flat release file against live attestations; any failure stops the loop.
  for asset in ./*; do
    test -f "$asset"
    gh attestation verify "$asset" --repo dmblack/sheetfed \
      --signer-workflow dmblack/sheetfed/.github/workflows/release-build.yml \
      --signer-digest "$REHEARSAL_SHA" --source-digest "$REHEARSAL_SHA" \
      --source-ref "$REHEARSAL_REF" --deny-self-hosted-runners || exit 1
  done
)
```

GitHub enables manual dispatch only for a registered workflow with `workflow_dispatch` on the default branch, `main`; `--ref` selects the branch to run. See [GitHub's manual-workflow instructions](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/manually-run-a-workflow). The existing CI entry point meets that prerequisite and loads its optional rehearsal input and shared build from `development`. Normal CI runs still use their usual test path. Once the Release workflow is registered for manual dispatch, start the same shared build with `gh workflow run release.yml --ref development` instead. Neither entry point requires a tag, a temporary branch or merging a release preparation into `main`.

Download and inspect all three packages and both inventories. A passing rehearsal establishes the artifact handoff, native platform tests, assembly and attestation path for its exact commit. It does not test a release tag or GitHub draft creation: those remain separate checks on the first tagged release. Rehearsal notes identify the run and commit, and `manifest.json` marks the result as a rehearsal. The workflow creates those notes in its build workspace; it does not commit a changelog change to the repository.

[Rehearsal 47747988333, attempt 1](https://github.com/dmblack/sheetfed/actions/runs/47747988333/attempts/1) passed this path for source [c4122afe7dff4454de8994c83f74113993b9ba3f](https://github.com/dmblack/sheetfed/commit/c4122afe7dff4454de8994c83f74113993b9ba3f), with internal version `0.0.0-rehearsal.47747988333.1`. All ten downloaded assets passed independent content, checksum and live GitHub attestation verification. The [evidence in decision 0037](decisions/0037-rehearse-releases-and-require-distributions.md#verification) records artifact identities and scope. Workflow artifacts are retained for seven days. This result applies to that source commit; later commits, including documentation changes, require their own checks.

If a rehearsal fails, fix the cause, push the change to `development` and start a **new manual dispatch** using the command above. This builds and tests all artifacts under a new run identity. Full and partial reruns within an existing run have not been verified as recovery paths. GitHub increments `GITHUB_RUN_ATTEMPT` for a rerun; retained successful build outputs can still describe the previous attempt, which assembly refuses when it checks the current context. Starting a new dispatch avoids mixing those attempts. See [GitHub's rerun instructions](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/re-run-workflows-and-jobs). Recovery for a tagged release and its draft remains to be verified with the first actual release.

## Make a release

The [release checklist](release-checklist.md) separates RC preparation, candidate PR checks, tagged draft checks and stable validation. Complete the phase for the action being taken. The first RC is intended to exercise tag validation and draft creation, so those checks follow its tag. Remaining desktop, clean-machine and decision-review work is tracked through RC validation before a stable release.

`make release` and `make tag` do the steps on your computer, like this:

1. Review the checklist's RC-preparation evidence and remaining validation limits. The owner's readiness for the first RC authorizes its preparation; individual ADR statuses remain as recorded.
2. On `development`, with no uncommitted changes, run `make release VERSION=2026.12.29-rc.2` for the current candidate. It adds a section for the release to the top of `CHANGELOG.md`, from the commits since the last release, shows it, and commits it as `chore: release <version>`. Review that section to complete RC preparation. For later candidates, `make release` chooses today's next RC. Use `FINAL=1 make release` for today's stable version after stable validation, or `make release VERSION=<version>` to choose. To see the section first, without changing anything, run `make changelog`.
3. Push `development`, and open a pull request to `main`:

   ```sh
   # Push the prepared candidate and request the required main-branch checks.
   git push origin development
   gh pr create --base main --head development --title "Release 2026.12.29-rc.2"
   ```

   Complete the candidate-PR phase: the pull request must pass CI's `test` check and `distribution-checks`, and its changes and changelog must be reviewed. The latter check requires the distribution build and both native platform jobs to succeed. Merge it with a merge commit. Pushes to `development` are not tested on GitHub, so run the tests locally first, with `make test` or `make check`. This step prepares the candidate on `main`; it creates no tag or release.
4. On `main`, run `make tag`. It pulls `main`, checks that no commit came after the release commit, tags the release that is at the top of `CHANGELOG.md`, and asks before pushing the tag. If a commit came after the release commit, its changes are not in the changelog: run `make release` again for a new version.
5. Wait for the release workflow. It checks the tag, makes the package and runs every test, on the source and on the package installed from its file. It builds both distributions from **the package that passed the tests** and requires the Linux and Windows jobs to pass. Assembly rechecks the exact tested artifacts and creates the complete release files. The shared build signs them and verifies their provenance. A separate tag-only job creates a draft, with the release's section of `CHANGELOG.md` as its notes. Only the draft job can write releases; signing and draft jobs run no project code.
6. Complete the tagged-draft phase: download every asset, verify the hashes, manifests and attestations against the tagged commit, and review the licences, inventories and release notes. For the first RC, also record that tag validation and draft creation ran successfully.
7. Publish the reviewed RC draft as a pre-release for validation. Complete the checklist's stable-validation phase before preparing a stable version, then repeat the PR and tagged-draft checks for that exact version before publishing its reviewed draft. Tags with a suffix, such as `-rc.1`, are marked as pre-releases.

## First-release recovery

There is no previous published release to restore. Release tags cannot be moved or deleted. If the first tagged workflow, draft inspection or RC validation finds a problem, keep that tag, fix the cause on `development` and prepare a new candidate, such as `2026.12.7-rc.2`. An unusable unpublished draft can be deleted; its tag remains. Repeat the PR, tagged-draft and asset checks for the new version before publication. If an RC has already been published, leave its history intact and direct users to the corrected candidate.

This is the fix-forward plan for the first release. The `2026.12.7-rc.1` tagged build recovered from a temporary HTTP 429 during a pinned download by rerunning every job on the unchanged tag and source; [PR #1](https://github.com/dmblack/sheetfed/pull/1) records the fresh attempt identities and verified assets. That full rerun required no source or tag changes. Partial reruns remain unverified, and source or asset defects still require a new candidate.

## The changelog

`CHANGELOG.md` has a section for each release, newest first. It lists every commit since the release before it, with a link, and starts with any breaking changes, from `!` or `BREAKING CHANGE:` in a commit. Merges and release commits are left out.

- A release candidate, such as `2026.12.5-rc.2`, lists the commits since the last tag, such as `2026.12.5-rc.1`.
- A release, such as `2026.12.5`, lists the commits since the last release that was not a candidate, so it rolls up its candidates.
- The first release lists every commit.

The commit messages are the changelog, so write them for the people who use Sheetfed.
