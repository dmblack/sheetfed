# 0012: Build, release and update through GitHub

- **Status:** Accepted (GitHub and development-only Docker); Implemented (checks and release workflow). The release workflow has not run on GitHub yet. The release contents are replaced by [decision 0031](0031-release-an-npm-package.md): an npm package, not a binary
- **Date:** 2026-12-01

## Decision

- Host the project in a public GitHub repository and do the work on `development`. `main` is protected. Changes need a pull request and passing checks.
- Checks run on pull requests to `main`, when started by hand, and for release tags. Pushes to `development` are tested locally, not on GitHub, so that GitHub only runs the checks when a release is being prepared. They test the source and the package on both browsers, in a Debian container, as an unprivileged user with Chromium's sandbox on.
- GitHub actions are fixed to a full commit, and checks can only read the repository.
- A version tag on `main` starts the release workflow. It creates a **draft**, and a person checks and publishes it. Each release has the package, changelog, SBOM, manifest, hashes and signed build provenance. See [building and releasing](../releasing.md).
- The release runs the normal checks, then takes the tested package from the container. Nothing is rebuilt after testing.
- The build job can only read the repository. The job that signs the files and creates the draft does not check out or run project code.
- Releases are an npm package and source code ([decision 0031](0031-release-an-npm-package.md)). Chromium, the DocBook tools and fonts are not included, and each release lists the browser versions it was tested with.
- **Proposed:** update Chromium separately from the publisher. Test each update and compare sample PDFs, without delaying security fixes.

## Consequences

- The checks install Debian's current Chromium, so security updates are tested automatically, but two runs may use different versions. Each run logs the versions it used. A release records them.
- Docker's default seccomp filter and AppArmor profile each stopped Chromium's sandbox from starting. Both had to be turned off in local tests (Docker 26.1.5 on Debian 13). The test container turns off both, but has no network or Linux capabilities, uses `no-new-privileges` and runs as an unprivileged user. The temporary GitHub runner also turns off an Ubuntu restriction. **Do not copy these settings to production.** Sheetfed does not support containers; see [0015](0015-no-container-support.md).
- In a local rehearsal, every test passed and the SBOM was valid under the CycloneDX 1.6 schema. Ten invalid tags were rejected. Changed and extra files, an altered binary, an invalid version and incomplete tests were also rejected. A build from source without Docker was identical to the tested binary.
- Signing, creating the draft and starting from a tag can only be tested on GitHub, so the first release candidate will test them.
- The SBOM uses the component versions that Node reports. Node could include other components that it does not report. `LICENSE-node.txt` is Node's full licence file.
