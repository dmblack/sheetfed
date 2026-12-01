# 0015: Do not support containers

- **Status:** Accepted
- **Date:** 2026-12-01

## Decision

Do not provide container images, container settings or support for running Sheetfed in a container.

Use Docker only during development, including for the automated tests on GitHub. It gives those tests a known Debian system. Do not publish the test image or require Docker to build or run Sheetfed.

## Consequences

- Releases do not include a container image.
- The test container settings are not a guide to running Sheetfed. They turn off two of Docker's default protections so that Chromium's sandbox can start. See [0012](0012-build-release-and-update.md).
- The MIT licence lets people run Sheetfed in their own containers, but the project does not support it.
