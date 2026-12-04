# Release candidate checklist

Complete every item before tagging a release candidate. An unticked item is unfinished or has not been checked for this candidate.

## Decide

- [x] Name: Sheetfed. The owner chose not to do a trademark check
- [x] Licence: MIT
- [x] [Mission](mission.md) agreed
- [x] Version format: dates, such as `2026.12.01-rc1`
- [ ] Review of every **Implemented** or **Proposed** [decision](decisions/README.md)
- [x] PDF/A decision: out of scope, and `target.conformance` removed

## Build and check

- [ ] GitHub checks pass on the exact commit being released
- [ ] Source and binary pass on the full browser and headless shell, and with the DocBook tools, using current Debian security updates
- [ ] Sample PDFs have been checked by eye, including marked documents
- [ ] Node, esbuild, Chromium, Java, Saxon, Jing, FOP, DocBook XSL, DocBook schema and font versions are recorded
- [ ] Known limits are in the release notes

## Publish

- [x] Release workflow built and rehearsed locally
- [ ] Release workflow reviewed, and tested on GitHub with a draft release
- [ ] Binary includes its SHA-256 hash, our licence, the licences for Node and its bundled components, and an SBOM
- [ ] Signed build provenance can be verified
- [ ] The downloaded release, not a local build, has been tested on a clean machine
- [ ] Previous release or rollback plan recorded
