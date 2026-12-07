# 0018: Use dates as versions

- **Status:** Accepted (dates and release tags); Implemented (details). The format is changed by [decision 0031](0031-release-an-npm-package.md): no leading zeros, such as `2026.12.5-rc.1`, so that the tag is also the npm package's version
- **Date:** 2026-12-01

## Decision

Use the date, `YYYY.M.D` without leading zeros, with a pre-release suffix when needed, such as `2026.12.5-rc.1`. Before [decision 0031](0031-release-an-npm-package.md), it was `YYYY.MM.DD`, such as `2026.12.01-rc1`. Create releases only from version tags on `main`. Release tags cannot be moved or deleted. Fix a bad release with a new version.

The Git tag is the only version number. `ci/pack.sh` puts it in the package. The release workflow rejects tags that are not in this format, do not have a real date or are not on `main`.

## Consequences

- `package.json` in the source has `0.0.0-development`. The package for a release has the tag.
- A date shows when a release was made, but not whether it contains breaking changes. The changelog must show them.
