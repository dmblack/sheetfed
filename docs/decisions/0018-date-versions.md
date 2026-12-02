# 0018: Use dates as versions

- **Status:** Accepted (date format and release tags); Implemented (details)
- **Date:** 2026-12-01

## Decision

Use `YYYY.MM.DD`, with a suffix when needed, such as `2026.12.01-rc1`. Create releases only from version tags on `main`. Release tags cannot be moved or deleted. Fix a bad release with a new version.

The Git tag is the only version number. The build adds it to the binary. The release workflow rejects tags that are not in this format, do not have a real date or are not on `main`.

## Consequences

- These are not valid npm versions because parts such as `01` start with zero. `package.json` therefore has no version.
- A date shows when a release was made, but not whether it contains breaking changes. The changelog must show them.
