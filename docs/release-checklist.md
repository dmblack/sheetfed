# Release candidate checklist

Complete every item before tagging a release candidate. An unticked item is unfinished or has not been checked for this candidate.

## Decide

- [ ] Final name that does not include "Chromium" or "Chrome", after a trademark check
- [ ] Licence, and whether the repository is public or private
- [ ] Version number, such as `0.1.0-rc.1`
- [ ] Review of every **Implemented** or **Proposed** [decision](decisions/README.md)
- [ ] Whether PDF/A is included. If not, the release notes must say it is not supported

## Build and check

- [ ] GitHub checks pass on the exact commit being released
- [ ] Source and binary pass on the full browser and headless shell, using current Debian security updates
- [ ] Sample PDFs have been checked by eye, including marked documents
- [ ] Node, esbuild, Chromium and font versions are recorded
- [ ] Known limits are in the release notes

## Publish

- [ ] Release workflow built, reviewed and tested with a draft release
- [ ] Binary includes its SHA-256 hash, our licence, the licences for Node and its bundled components, and an SBOM
- [ ] Signed build provenance can be verified. Check that the repository's visibility and GitHub plan support it
- [ ] The downloaded release, not a local build, has been tested on a clean machine
- [ ] Previous release or rollback plan recorded

If there is a container, also check that it runs as an unprivileged user with Chromium's sandbox on and reviewed seccomp and AppArmor profiles.
