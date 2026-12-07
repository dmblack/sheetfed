# 0037: Rehearse releases and require distribution checks before merging

- **Status:** Accepted (owner approved both changes); Implemented; main ruleset and complete GitHub rehearsal independently verified for c4122afe; tag validation, draft creation and tagged recovery pending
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
7. Recover from a failed rehearsal by fixing the cause and starting a new manual dispatch. Do not depend on full or partial reruns within an existing run: those recovery paths remain unverified. A retained successful build can carry context from an earlier attempt while assembly receives the new attempt number and refuses the mismatch. A fresh dispatch rebuilds the complete artifact chain with one run identity.

## Verification

The [releasing instructions](../releasing.md#rehearse-without-a-release) describe dispatch from `development` through the existing CI entry point, downloading the assembled files and checking their hashes and attestation. Manual dispatch is available only for a workflow registered from the default branch; choosing `development` selects the updated CI definition and shared build there. The Release wrapper offers the shorter direct entry point after it is registered.

GitHub's [manual workflow instructions](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/manually-run-a-workflow) and [CLI attestation verification reference](https://cli.github.com/manual/gh_attestation_verify) were checked on 2026-12-07. The latter requires an explicit signer-workflow or signer-repository constraint for attestations made by a reusable workflow; the download instructions name `release-build.yml`.

The first [standalone distribution run](https://github.com/dmblack/sheetfed/actions/runs/47740161462) and [manual rehearsal](https://github.com/dmblack/sheetfed/actions/runs/47740154451) stopped at the same Windows timing test. The distribution gate failed, and release assembly and signing did not run. The test gave a real browser three seconds to reach its finisher and allowed less cleanup time than the API permits. A test-only change in [e60eccff53a6ddf5dda9aa81728dd55f6d89c20b](https://github.com/dmblack/sheetfed/commit/e60eccff53a6ddf5dda9aa81728dd55f6d89c20b) uses a controlled CDP fixture and prepares a valid PDF before timing, then checks finisher entry, the abort reason and cleanup. Real-browser cleanup integration remains covered. Both [ordinary CI](https://github.com/dmblack/sheetfed/actions/runs/47743870332) and [standalone Distributions](https://github.com/dmblack/sheetfed/actions/runs/47743873577) passed for that commit.

The [second manual rehearsal](https://github.com/dmblack/sheetfed/actions/runs/47744396262), also at `e60eccff53a6ddf5dda9aa81728dd55f6d89c20b`, passed the corrected finisher test but stopped at a different Windows integration test. The localhost network-isolation test reached its ten-second override before it could check the expected `ATTEMPTS` result. The follow-up test-only correction in [c4122afe7dff4454de8994c83f74113993b9ba3f](https://github.com/dmblack/sheetfed/commit/c4122afe7dff4454de8994c83f74113993b9ba3f) removes that override and uses the existing 120-second default, retaining all four expected results and the assertion that the server receives only the control request. Targeted checks passed with both browsers. The distribution gate again blocked release assembly and signing.

For `c4122afe7dff4454de8994c83f74113993b9ba3f`, both [ordinary CI](https://github.com/dmblack/sheetfed/actions/runs/47747996947) and [standalone Distributions](https://github.com/dmblack/sheetfed/actions/runs/47747992901) passed. The Windows full suite reported 388 passes, no failures and four expected skips; native Linux and Windows suites each reported 52 passes. Both previously failing publishing tests passed. GitHub's required `test` and `distribution-checks` contexts were independently confirmed successful under app `15368` for this commit.

The complete [manual rehearsal, run 47747988333, attempt 1](https://github.com/dmblack/sheetfed/actions/runs/47747988333/attempts/1), then passed every job through signing and verification. Its source was `c4122afe7dff4454de8994c83f74113993b9ba3f` at `refs/heads/development`; its internal version was `0.0.0-rehearsal.47747988333.1`. The npm stage passed 392 source tests and 11 installed CLI tests on each of the full browser and headless shell, with no failures or skips. Both native platform jobs and the final distribution gate succeeded before assembly.

| Workflow artifact | Immutable artifact ID |
| --- | --- |
| Exact tested npm package, logs, notes and context | `16028844626` |
| Both platform archives and inventories | `16029221640` |
| Complete assembled release files | `16030216928` |
| Provenance bundle and verification receipts | `16029488679` |

Independent download verification required exactly ten assembled assets and checked all checksums, manifests, run and attempt identity, artifact IDs, tested npm bytes and notes, both archives' actual contents and complete inventories, and browser test logs. The distribution and assembled-release workflow ZIPs each matched their live GitHub API digest. The tested-package and release-verification artifacts were downloaded with the GitHub CLI, and their files were checked separately. The tested npm archive's SHA-256 was `eb77c0e1a0c03e3630a91e5ba37411333978e580a80a481a864143bbfb452f54`.

Each of the ten assets also passed a separate `gh attestation verify` call retrieving attestations from GitHub's API. Verification constrained the signer to `release-build.yml`, the source and signer commit to `c4122afe7dff4454de8994c83f74113993b9ba3f`, the source ref to `refs/heads/development` and the runner to GitHub-hosted infrastructure. Independent review of the saved provenance bundle and receipts confirmed exactly those ten subjects and the expected run and attempt. No tags or GitHub releases were created.

On 2026-12-07, `main` ruleset `28437586` was updated and read back independently. It requires `test` and `distribution-checks`, both bound to the GitHub Actions app (`15368`). All other writable ruleset fields were preserved. Those checks passed in the runs linked above. A fresh read-back after the successful rehearsal still matched the reviewed writable fields.

GitHub's [rerun instructions](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/re-run-workflows-and-jobs) and [variables reference](https://docs.github.com/en/actions/reference/workflows-and-actions/variables) describe rerunning jobs and the incrementing `GITHUB_RUN_ATTEMPT`. Assembly compares the current run context with the context preserved alongside the tested package. The supported recovery starts a new dispatch; full and partial rerun recovery remains unverified.

The workflow artifacts are retained for seven days. This evidence applies to the exact `c4122afe7dff4454de8994c83f74113993b9ba3f` source commit and the artifacts identified above; it does not cover later commits, including the documentation commit recording these results. The [release checklist](../release-checklist.md) keeps actual tag validation, draft creation and candidate-specific checks separate from the rehearsal.

### Desktop and visual checks

On 2026-12-07, the owner published a five-page DocBook sample on a Windows 11 Intel/AMD x64 desktop using `0.0.0-rehearsal.47747988333.1`. The returned `Windows 11 Sample.pdf` had SHA-256 `41b9dcf2eba2e881a802889d3db5242b284494c8a62fd432a85306a26f5b5b2d`. All five rendered pages were pixel-identical to the Linux reference; 128 word bounding boxes and 2,198 bytes of extracted text matched, and all seven fonts were embedded. The PDF byte difference was attributable to CRLF in XMP metadata, adding 19 bytes on Windows. All five pages were also inspected visually.

The Windows command omitted the optional layout, glyph, resource and intermediate output flags. This establishes a successful desktop PDF publication; clean-machine prerequisites, paths containing spaces and those optional desktop outputs remain RC-validation work before stable publication.

The exact rehearsal Linux distribution also published `examples/basic` with caller-supplied Chromium. The two-page HTML sample had SHA-256 `cc18becc29823f9ef7ed0a6e852533b59ec4a9edd29af9f826a0374aa7725929`. Both pages were inspected visually; markings, the page break and page numbering appeared correct. These samples were made with the rehearsal version and do not replace checks of the upcoming RC's own downloads.

The owner confirmed readiness to prepare the first RC, `2026.12.7-rc.1`. The [phased checklist](../release-checklist.md) separates that preparation and PR from the first tagged draft, then carries clean-machine, Windows desktop and remaining decision reviews through validation before a stable release. Individual accepted decision records retain their original decisions and historical evidence. The first release uses the [fix-forward recovery plan](../releasing.md#first-release-recovery), because no earlier published release exists.

## Limits

A manual rehearsal signs and stores build artifacts on GitHub. It does not publish a GitHub release, attach assets to one or test the tag checks. Actual tag validation, draft creation and recovery for a tagged release remain pending. Successful checks on an earlier development commit do not establish success for a later release commit. Running the platform tests on hosted runners also does not replace the clean-machine and ordinary Windows desktop checks required by earlier decisions.
