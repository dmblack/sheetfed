# 0037: Rehearse releases and require distribution checks before merging

- **Status:** Accepted (owner approved both changes); Implemented (manual workflow and final distribution gate); GitHub rehearsal and ruleset verification pending
- **Date:** 2026-12-07
- **Supplements:** [0012](0012-build-release-and-update.md), [0031](0031-release-an-npm-package.md) and [0035](0035-require-tested-release-distributions.md)

## Context

CI and the standalone Linux and Windows distribution workflows passed for the development changes. That did not exercise the release workflow's handoff of the exact tested npm artifact to the distribution workflow, its assembly job or GitHub attestation. The release workflow could only start from a version tag, while the owner wanted to verify those paths without declaring a release candidate.

The `main` ruleset required CI's `test` check, but did not require successful distribution tests. A change could therefore reach `main` before both platform jobs had passed.

## Decision

1. Extract the package, test, distribution, assembly and signing jobs into one reusable `release-build.yml` workflow. Add `workflow_dispatch` to the Release wrapper. A manual run is always a rehearsal; a version-tag push remains the only event that can run the wrapper's separate draft job. Do not add a dispatch option that creates a release or a tag.
2. Add an optional `release-rehearsal` boolean input to the existing CI workflow's manual entry point. When true, call the same shared release build in rehearsal mode. Keep normal CI behavior otherwise. This provides the first dispatch from `development` while GitHub does not yet offer the Release wrapper for manual dispatch. It avoids merging to `main` or creating a temporary branch just to start the rehearsal.
3. Use the internal version `0.0.0-rehearsal.<run_id>.<attempt>` to identify each rehearsal's npm package and distributions. Generate rehearsal notes in the build workspace, preserve them with the tested artifact for assembly, and record the rehearsal kind in the manifest. Do not run the local release-preparation commands, make a release commit or create a version tag.
4. Keep the same npm tests, immutable package artifact, reusable distribution workflow, native Linux and Windows jobs, archive-content verification, complete release assembly and attestation as a tagged run. Keep the assembled files as downloadable workflow artifacts. Project-code jobs retain read-only repository access. The shared signing job needs `contents: read`, `attestations: write` and `id-token: write`; only the tag-only draft job has `contents: write`. The attestation identifies `release-build.yml` as its signer workflow.
5. Add one stable `distribution-checks` job that runs after the distribution build and both platform jobs, even if an earlier job fails, is skipped or is cancelled. It succeeds only when all three jobs report success. Require `distribution-checks` alongside CI's `test` in the existing `main` ruleset. Preserve the ruleset's other protections.
6. Treat rehearsal evidence as applying to the run's exact commit and artifacts. It does not establish tag validation or GitHub draft creation. Keep those checks pending until an actual tagged release, and verify downloaded hashes and provenance before publication.

## Verification

The [releasing instructions](../releasing.md#rehearse-without-a-release) describe dispatch from `development` through the existing CI entry point, downloading the assembled files and checking their hashes and attestation. Manual dispatch is available only for a workflow registered from the default branch; choosing `development` selects the updated CI definition and shared build there. The Release wrapper offers the shorter direct entry point after it is registered.

GitHub's [manual workflow instructions](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/manually-run-a-workflow) and [CLI attestation verification reference](https://cli.github.com/manual/gh_attestation_verify) were checked on 2026-12-07. The latter requires an explicit signer-workflow or signer-repository constraint for attestations made by a reusable workflow; the download instructions name `release-build.yml`.

Local workflow checks, the live `main` ruleset and the first manual rehearsal must be verified before recording the change as tested on GitHub. A future rehearsal result should include its run URL and source commit. The [release checklist](../release-checklist.md) keeps actual tag validation and draft creation separate from the rehearsal.

## Limits

A manual rehearsal signs and stores build artifacts on GitHub. It does not publish a GitHub release, attach assets to one or test the tag checks. Successful checks on an earlier development commit do not establish success for a later release commit. Running the platform tests on hosted runners also does not replace the clean-machine and ordinary Windows desktop checks required by earlier decisions.
