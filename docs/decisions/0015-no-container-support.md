# 0015: Do not support containers

- **Status:** Accepted (no support); Implemented (Docker for tests)
- **Date:** 2026-12-01

## Decision

Do not provide container images, container settings or support for running Sheetfed in a container.

Docker is used only in the automated tests, to give them a known Debian system. The test image is not published. This use of Docker is an implementation choice and can be replaced.

## Consequences

- Releases do not include a container image.
- The test container settings are not a guide to running Sheetfed. They turn off two of Docker's default protections so that Chromium's sandbox can start. See [0012](0012-build-release-and-update.md).
- The MIT licence lets people run Sheetfed in their own containers, but the project does not support it.
