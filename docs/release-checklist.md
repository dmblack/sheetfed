# Release candidate checklist

Complete every item before tagging a release candidate. An unticked item is unfinished or has not been checked for this candidate.

## Decide

- [ ] Trademark check for the name Sheetfed
- [x] Licence: MIT
- [ ] Mission agreed
- [ ] Version number, such as `0.1.0-rc.1`
- [ ] Review of every **Implemented** or **Proposed** [decision](decisions/README.md)
- [ ] PDF/A decision, based on the agreed mission, including whether to keep `target.conformance`

## Build and check

- [ ] GitHub checks pass on the exact commit being released
- [ ] Source and binary pass on the full browser and headless shell, using current Debian security updates
- [ ] Sample PDFs have been checked by eye, including marked documents
- [ ] Node, esbuild, Chromium and font versions are recorded
- [ ] Known limits are in the release notes

## Publish

- [ ] Release workflow built, reviewed and tested with a draft release
- [ ] Binary includes its SHA-256 hash, our licence, the licences for Node and its bundled components, and an SBOM
- [ ] Signed build provenance can be verified
- [ ] The downloaded release, not a local build, has been tested on a clean machine
- [ ] Previous release or rollback plan recorded
