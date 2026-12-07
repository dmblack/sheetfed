# Release candidate checklist

Complete every item before tagging a release candidate. An unticked item is unfinished or has not been checked for this candidate.

Every release requires the npm package and tested Linux x64 and Windows x64 distributions, with both inventories ([decisions 0032](decisions/0032-self-contained-distributions.md) and [0035](decisions/0035-require-tested-release-distributions.md)). Use the [manual rehearsal](releasing.md#rehearse-without-a-release) to check the package, distribution, assembly and attestation path without creating a tag or release candidate. A rehearsal does not check tag validation or draft creation.

The completed rehearsal below applies to [c4122afe7dff4454de8994c83f74113993b9ba3f](https://github.com/dmblack/sheetfed/commit/c4122afe7dff4454de8994c83f74113993b9ba3f), tested in [run 47747988333, attempt 1](https://github.com/dmblack/sheetfed/actions/runs/47747988333/attempts/1). It does not establish candidate-specific checks for a later commit, including later documentation commits. The workflow artifacts are retained for seven days.

## Decide

- [x] Name: Sheetfed. The owner chose not to do a trademark check
- [x] Licence: MIT
- [x] [Mission](mission.md) agreed
- [x] Version format: dates without leading zeros, such as `2026.12.5-rc.1`, which are also npm versions
- [ ] Review of every **Implemented** or **Proposed** [decision](decisions/README.md)
- [x] PDF/A decision: out of scope, and `target.conformance` removed

## Build and check

- [ ] GitHub checks pass on the exact commit being released
- [x] The `main` ruleset requires both `test` and `distribution-checks`; the latter requires a successful build and both platform jobs (verified 2026-12-07; see [0037](decisions/0037-rehearse-releases-and-require-distributions.md))
- [ ] Source and the installed package pass on the full browser and headless shell, and with the DocBook tools, using current Debian security updates
- [ ] The Linux x64 and Windows x64 distributions are made from the lock file's downloads, and pass the tests on their own platform with nothing else installed
- [ ] The package passes on Windows, with the tools from the Windows distribution
- [ ] Sample PDFs have been checked by eye, including marked documents
- [ ] Node, npm, Chromium, Java, Saxon, Jing, FOP, DocBook XSL, DocBook schema and font versions are recorded
- [ ] `make release` has added the release to `CHANGELOG.md`, and its commits read well enough for the people who use it

## Publish

- [x] Release contents agreed: npm, Linux x64 and Windows x64 packages, plus both inventories
- [ ] Updated release workflow rehearsed locally with all three packages
- [x] Manual GitHub rehearsal passes npm tests, both platform jobs, exact-artifact assembly and attestation ([run 47747988333](https://github.com/dmblack/sheetfed/actions/runs/47747988333/attempts/1), source `c4122afe7dff4454de8994c83f74113993b9ba3f`; evidence in [0037](decisions/0037-rehearse-releases-and-require-distributions.md))
- [x] Release workflow reviewed, including the tag-only draft job (reviewed at `c4122afe7dff4454de8994c83f74113993b9ba3f`; draft execution remains pending)
- [ ] First tagged release passes tag validation and creates the expected GitHub draft
- [ ] The package has our licence, and the release has its SHA-256 hash and an SBOM of its whole surface
- [ ] Each distribution has the licence and notice files of every part, and an inventory with each file's hash, each part's version, licence and source, and what it needs from the operating system
- [x] Signed build provenance can be verified (all ten downloaded rehearsal assets verified against live GitHub attestations; see [0037](decisions/0037-rehearse-releases-and-require-distributions.md))
- [ ] Downloaded npm package and both distributions have been tested on clean machines with their declared prerequisites
- [ ] Previous release or rollback plan recorded
