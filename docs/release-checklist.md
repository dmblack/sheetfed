# Release checklist

Complete each phase before taking its next action. Preparing a candidate, testing its pull request, checking its tagged draft and approving a stable release are separate steps. An unticked item is unfinished for that phase; later phases do not prevent candidate preparation.

Every release requires the npm package and tested Linux x64 and Windows x64 distributions, with both inventories ([0032](decisions/0032-self-contained-distributions.md) and [0035](decisions/0035-require-tested-release-distributions.md)). The candidate being prepared is `2026.12.29-rc.2`, with optional independently validated DocBook PDF/A-1b, 2b and 3b. The owner excluded macOS from this release's scope on 2026-12-09.

The previous published candidate, [`2026.12.22-rc.1`](https://github.com/dmblack/sheetfed/releases/tag/2026.12.22-rc.1), was published as a prerelease. The `2026.12.29-rc.1` draft remains unpublished: its [tagged workflow](https://github.com/dmblack/sheetfed/actions/runs/52438273721) passed and all ten downloaded assets passed checksum and live attestation checks, but the SBOM omitted the caller-supplied veraPDF validator and the manifest omitted its tested version. Preserve that protected tag and repeat the PR and tagged-draft checks for the corrected candidate's own source and assets. The tagged PDF/A integration tests ran on Linux; the Windows distribution checks did not establish Windows PDF/A behavior.

Before candidate preparation, the PDF/A changes passed 440 source tests on Linux with Chromium, including actual FOP 2.10 and veraPDF 1.28.2 validation of all three profiles. The test image also passed 27 PDF/A, schema and tools tests with networking disabled. After splitting the integration test into independently timed checks, the staged feature commit passed the pre-commit suite on both Chromium and Chromium Headless Shell, and all 13 release-tooling regression tests passed. These checks do not establish Windows PDF/A behavior or replace candidate PR and tagged-draft checks.

The production changes at `fc661d57cb150e4207a969c00fab9115febf33fa` passed [CI 48208378254](https://github.com/dmblack/sheetfed/actions/runs/48208378254): 426 source tests and 19 installed-CLI tests per browser, plus the complete 1,588-page catalog with a 2 GiB Java heap. [Distributions 48208378472](https://github.com/dmblack/sheetfed/actions/runs/48208378472) passed 73 native tests per platform and Windows' full suite with 420 passes and six expected platform skips. Those results establish preparation evidence for the production changes; the release commit and downloaded candidate need their own later checks.

Direct checks of the `2026.12.8-rc.1` Linux bundle reproduced the README's page images, layout and glyphs, but two concurrent DocBook jobs exposed FOP's shared font-cache writes: one job failed with an unexpected-EOF cache warning. A sequential retry passed. [PR #2](https://github.com/dmblack/sheetfed/pull/2) records the checks and finding. The owner requested a cache fix and another freshly tested candidate before publication. Earlier protected tags remain intact; earlier drafts are kept unpublished.

The completed rehearsal applies to [c4122afe7dff4454de8994c83f74113993b9ba3f](https://github.com/dmblack/sheetfed/commit/c4122afe7dff4454de8994c83f74113993b9ba3f), tested in [run 47747988333, attempt 1](https://github.com/dmblack/sheetfed/actions/runs/47747988333/attempts/1). Its artifacts are retained for seven days. Those results and the manual samples below establish preparation evidence; the candidate's own commit and downloads need the later checks.

## RC preparation

- [x] Owner authorized a new release candidate and publication after fresh checks on 2026-12-09; macOS is outside this release's scope. This does not change the individual [decision statuses](decisions/README.md)
- [x] Name: Sheetfed; licence: MIT; [mission](mission.md) agreed; owner chose not to do a trademark check
- [x] Date versions agreed, such as `2026.12.7-rc.1`; PDF/A scope was later changed by [0039](decisions/0039-validated-pdfa.md)
- [x] Release contents agreed: npm, Linux x64 and Windows x64 packages, plus both inventories
- [x] The `main` ruleset requires `test` and `distribution-checks`; the latter requires the build and both platform jobs to succeed (verified again 2026-12-09; [0037](decisions/0037-rehearse-releases-and-require-distributions.md))
- [x] Manual GitHub rehearsal passed npm tests, both platform jobs, exact-artifact assembly, signing and verification ([run 47747988333](https://github.com/dmblack/sheetfed/actions/runs/47747988333/attempts/1), source `c4122afe7dff4454de8994c83f74113993b9ba3f`)
- [x] Release workflow reviewed, including the tag-only draft job; execution of that job remains a tagged-draft check
- [x] All ten downloaded rehearsal assets passed live GitHub attestation verification ([evidence](decisions/0037-rehearse-releases-and-require-distributions.md#verification))
- [x] Windows 11 Intel/AMD x64 desktop published the five-page DocBook sample; its pages matched the Linux reference and were inspected visually ([details](decisions/0037-rehearse-releases-and-require-distributions.md#desktop-and-visual-checks))
- [x] The rehearsal Linux distribution published the two-page HTML example with caller-supplied Chromium; both pages, markings, page break and numbering were inspected visually ([details](decisions/0037-rehearse-releases-and-require-distributions.md#desktop-and-visual-checks))
- [x] First-release recovery plan recorded: there is no earlier published release to roll back to; preserve protected tags, fix forward in a new RC and verify its assets before publication ([process](releasing.md#first-release-recovery))
- [ ] Prepare `2026.12.29-rc.2` in `CHANGELOG.md` and review its changes for readers

## Candidate PR checks

- [ ] Push the prepared candidate on `development` and open its pull request to `main`
- [ ] CI's `test` and Distributions' `distribution-checks` pass for the proposed merge
- [ ] Review the candidate changes, changelog and recorded validation limits
- [ ] Merge with a merge commit; confirm the prepared release is at the top of the changelog and no later change is missing from it

Completing this phase makes the candidate ready to tag. Preparing or merging the PR does not create a tag or publish a release.

## Tagged draft checks

- [ ] Push the candidate's protected version tag and confirm tag validation succeeds on `main`
- [ ] The tagged source and installed npm package pass both browser suites with the DocBook tools; record the tested tool and font versions
- [ ] Both distributions are made from that exact tested npm archive and the locked downloads, and pass their native platform jobs
- [ ] Assembly verifies every packaged file, inventory, version, source identity and immutable artifact ID
- [ ] The tag-only job creates the expected draft; an RC is marked as a pre-release, and a stable version is not
- [ ] Download the draft's complete asset set; verify all hashes, manifests and live attestations against its tag and commit
- [ ] Check the npm package's licence and SBOM, and each distribution's licences, notices, inventory and operating-system prerequisites
- [ ] Review the draft's notes and assets, then publish an RC as a pre-release for validation, or a stable release after stable validation is complete

The previous tagged candidate verified tag validation and draft creation. After a pinned dependency download returned HTTP 429, a full rerun passed on the unchanged tag and source with fresh attempt identities. This establishes that specific full-rerun recovery; partial reruns remain unverified. Use the fix-forward plan for source or asset defects, and repeat every tagged-draft check for this candidate.

## Stable validation

- [ ] Review remaining **Implemented** or **Proposed** decisions with the owner; record any acceptance or replacement separately
- [ ] Complete a local release-workflow rehearsal with all three packages
- [ ] Test the downloaded npm package and both distributions on clean machines with their declared prerequisites
- [ ] Complete the Windows desktop support matrix and test installation, job and output paths containing spaces
- [ ] Check Windows desktop outputs requested by `--layout`, `--glyphs`, `--resources` and `--intermediate`; the manual desktop PDF check did not request them
- [ ] Inspect marked DocBook and HTML PDFs made from the downloaded RC, including document-specific layout and text
- [ ] Resolve RC findings in a new candidate and repeat the applicable checks

After these validation checks pass, prepare the stable changelog and PR, then repeat the PR and tagged-draft phases for the exact stable version before publication.

The GitHub rehearsal and ordinary desktop sample do not complete the clean-machine, paths-with-spaces or optional desktop-output checks above.
