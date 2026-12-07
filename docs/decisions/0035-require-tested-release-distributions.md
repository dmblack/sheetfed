# 0035: Require tested npm, Linux and Windows packages in every release

- **Status:** Accepted (owner requires all three packages and both inventories); Implemented (workflow and assembly); complete GitHub rehearsal pending
- **Date:** 2026-12-07
- **Accepts and supplements:** [0032](0032-self-contained-distributions.md), with the npm package from [0031](0031-release-an-npm-package.md) and the permission separation from [0012](0012-build-release-and-update.md)

## Context

The self-contained distributions already had a separate build and platform-test workflow. The release workflow only tested and attached the npm package. A successful npm release therefore did not establish that either platform distribution worked or that all three carried the same application.

The owner confirmed that each release must require npm, Linux x64 and Windows x64 packages and both platform inventories.

## Decision

1. Keep the npm release tests on both browsers and the installed package. Preserve that exact tarball, its test log and build information as an immutable workflow artifact. Pass its artifact ID, SHA-256 and required version to the reusable distribution workflow.
2. Release distribution builds download and verify that tarball. They never repack the source checkout. Pull-request and manual distribution builds can still make their own source package.
3. Before upload, inspect both real archives. Require their expected names, version and platform, identical embedded and external CycloneDX inventories, a complete inventory of all regular files, and exactly the tested npm package's file bytes under `app/`. Refuse links, special files, duplicate paths and paths outside the expected root. Record the source commit, npm hash and both archive and inventory hashes in `distributions.json`.
4. Both native platform jobs download the same immutable artifact by ID and check its hashes before extraction. Keep the minimal Linux environment and the Windows launcher check with only Windows folders on PATH. Run tests with the bundled Node and tools; Windows CLI tests use the packaged application. Chrome and Poppler remain test prerequisites where needed.
5. Release assembly depends on successful completion of the reusable workflow, including both platform jobs. Download the same tested npm and distribution artifact IDs, recheck their identities and actual contents, and require the complete file set before creating `release/`.
6. Include all three packages, both inventories, `distributions.json`, the npm SBOM, release notes, a release manifest and checksums. The manifest records the verified distribution identity and input artifact IDs. A separate job downloads the assembled artifact by ID, verifies checksums, attests every asset and creates a draft. It has release/signing permissions but no checkout or project-code execution; other jobs have read-only repository access.

## Verification

`node --test ci/release/check-fixtures.js` runs on the Linux build host. Eight tests use tiny real tar/ZIP fixtures to cover successful assembly and checksums, a missing platform, another commit/version/npm hash, changed inventories or archives, unexpected or uninventoried files, archive links, and self-consistent outer hashes and inventories carrying different application bytes. These tools are release-only requirements, so this suite is separate from the publisher's browser tests.

On 2026-12-07, both real distributions were built locally from the same npm archive with the current code. Manifest creation and assembly's full verification passed for both. The Linux launcher published with its bundled Node, tools and fonts on the host and in `debian:trixie-slim` with only `libatomic1` added. DocBook, resource, tools, FO, visibility and packaged CLI tests passed using the bundled Linux runtime and tools. Workflow linting passed with actionlint 1.7.12. These checks did not run the new Windows workflow or GitHub's signing and draft jobs.

GitHub's [reusable workflow documentation](https://docs.github.com/en/actions/how-tos/reuse-automations/reuse-workflows), [upload-artifact](https://github.com/actions/upload-artifact) and [download-artifact](https://github.com/actions/download-artifact) were checked on 2026-12-07 for reusable outputs and immutable artifact IDs. Workflow actions remain pinned to commits.

## Limits

Local archive checks and Linux tests do not establish that the updated workflow has run successfully on GitHub. A complete rehearsal must exercise Windows, cross-job downloads, attestations and draft assembly before publication. An ordinary Windows desktop and paths containing spaces remain checklist work from 0032.

Inventories and hashes establish which bytes were tested and assembled. They do not review the third-party components themselves. Updating bundled runtimes, tools, fonts, licences and their hashes remains part of release maintenance.
