# 0017: Make policy checks optional and pluggable

- **Status:** Accepted (optional, pluggable checks); Implemented (details)
- **Date:** 2026-12-01
- **Replaces:** the strict mode decision in [0006](0006-markings-and-strict-mode.md)

## Context

Network and system administrators need a way to help ensure that Sheetfed is used in line with its environment. This is an optional aid to compliance. The core should not depend on one set of rules.

## Decision

- A policy is a function that checks a copy of the job before the browser starts. It refuses the job by throwing an error or returning `false`. Any error is a refusal, and a policy cannot change the job.
- The included environment policy has the same marking rules as before, and applies them to the usual marking and to every marking in `markings.pages`. It does nothing unless `STRICT_MARKINGS` or its `strict` option is on.
- The library uses the environment policy by default. Callers can replace it with their own `policies`.
- The command always includes the environment policy. `--policy` adds checks but cannot replace it, and `--strict` turns it on.

## Consequences

- The core does not know any marking scheme or environment variable names. The environment policy is in `src/markings`, with the marking styles from [0006](0006-markings-and-strict-mode.md).
- `MarkingError` is now `PolicyError`. The library's `env` and `strict` options have moved to `environmentPolicy({ env, strict })`.
- This is **not a security boundary**. People who control the environment or calling code can change the checks. Policies do not check text in the document or changes made by finishers.
