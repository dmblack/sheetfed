# 0014: Use the MIT licence

- **Status:** Accepted
- **Date:** 2026-12-01

## Context

The project owner wants people to be able to use Sheetfed freely, with few conditions, and does not want payment or any other reward.

## Decision

Use the MIT licence, with "Sheetfed contributors" in the copyright notice.

## Evidence

Checked on 2026-12-01:

- Sheetfed has no npm runtime dependencies, and no third-party code was found in its source, tests or examples. All npm build packages use the MIT licence.
- The binary contains Node, which has its own licence file that also covers its bundled components. In Node 26.13.0, the GPL text in that file covers two ICU build files: `config.guess` and part of `aclocal.m4`. They are used to build ICU and are not part of the compiled program. Both have an exception that lets ICU distribute them under its own terms.

## Consequences

- Anyone can use, change, share or sell Sheetfed without payment. Copies must keep the copyright and licence notice. There is no warranty.
- Other people's versions can be closed source.
- There is no explicit patent grant.
- The build puts `LICENSE` and `LICENSE-node.txt` beside the binary, and fails if either is missing. Include both when sharing the binary. Since [decision 0031](0031-release-an-npm-package.md), there is no binary: the npm package has only Sheetfed's own code and its `LICENSE`.
- Check the licences again when Node or any dependency changes. Tools supplied by the caller have their own licences.

## Alternatives

BSD-2-Clause and BSD-3-Clause have similar conditions. BSD-3-Clause also limits using the copyright holder's name for promotion. 0BSD does not require a notice. The GPL was rejected because sharing the software, or a modified version, comes with more conditions, including providing the source code.

This is not legal advice.
