# Release candidate checklist

Complete every item before tagging a release candidate. An unticked item is unfinished or has not been checked for this candidate.

## Decide

- [x] Name: Sheetfed. The owner chose not to do a trademark check
- [x] Licence: MIT
- [x] [Mission](mission.md) agreed
- [x] Version format: dates without leading zeros, such as `2026.12.5-rc.1`, which are also npm versions
- [ ] Review of every **Implemented** or **Proposed** [decision](decisions/README.md)
- [x] PDF/A decision: out of scope, and `target.conformance` removed

## Build and check

- [ ] GitHub checks pass on the exact commit being released
- [ ] Source and the installed package pass on the full browser and headless shell, and with the DocBook tools, using current Debian security updates
- [ ] Sample PDFs have been checked by eye, including marked documents
- [ ] Node, npm, Chromium, Java, Saxon, Jing, FOP, DocBook XSL, DocBook schema and font versions are recorded
- [ ] `make release` has added the release to `CHANGELOG.md`, and its commits read well enough for the people who use it

## Publish

- [x] Release workflow built and rehearsed locally (rehearsed again for the npm package)
- [ ] Release workflow reviewed, and tested on GitHub with a draft release
- [ ] The package has our licence, and the release has its SHA-256 hash and an SBOM of its whole surface
- [ ] Signed build provenance can be verified
- [ ] The downloaded package, not a local one, has been installed and tested on a clean machine
- [ ] Previous release or rollback plan recorded
