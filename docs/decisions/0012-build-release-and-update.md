# 0012: Build, release and update through GitHub

- **Status:** Accepted (public GitHub repository and development branch); Implemented (checks defined); Proposed (releases)
- **Date:** 2026-12-01

## Decision

- Host the project in a public GitHub repository and do the work on `development`. **Proposed:** `main` holds released code, and changes reach it through reviewed pull requests.
- Checks run on pushes to `main` and `development`, and on pull requests. They test the source and binary on both browsers, in a Debian container, as an unprivileged user with Chromium's sandbox on.
- GitHub actions are fixed to a full commit, and checks can only read the repository.
- **Proposed:** releases use version tags and include the binary, SHA-256 hash, licences, software bill of materials (SBOM) and signed build provenance.
- **Proposed:** update Chromium separately from the publisher. Test each update and compare sample PDFs, without delaying security fixes.

## Consequences

- The checks install Debian's current Chromium, so security updates are tested automatically, but two runs may use different versions. Each run logs the versions it used. A release must fix and record them.
- Docker's default seccomp filter and AppArmor profile each stopped Chromium's sandbox from starting. Both had to be turned off in local tests (Docker 26.1.5 on Debian 13). The test container turns off both, but has no network or Linux capabilities, uses `no-new-privileges` and runs as an unprivileged user. The temporary GitHub runner also turns off an Ubuntu restriction. **Do not copy these settings to production.** A production container needs reviewed seccomp and AppArmor profiles that allow only what Chromium's sandbox needs.
- There is no release workflow yet. See the [release checklist](../release-checklist.md).
