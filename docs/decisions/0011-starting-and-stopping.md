# 0011: Define clear results, errors and stop behaviour

- **Status:** Implemented
- **Date:** 2026-12-01

## Decision

- The command uses exit codes 0 (published), 1 (failed), 2 (invalid command, job or finisher setup), 3 (marking refused), and 130 or 143 (stopped by SIGINT or SIGTERM).
- The library returns PDF bytes, uses `JobError` and `MarkingError`, and accepts an `AbortSignal`.
- Unknown job fields are errors, so a misspelt `markings` cannot produce an unmarked PDF.
- The command saves to a temporary file and then renames it. Messages go to standard error, so `-` can write only the PDF to standard output.
- The first stop signal cleans up, and a second exits immediately.

## Evidence

Testing found that stopping a job left its browser profile behind, and that a failed save could damage an existing PDF. Both are fixed and have tests.

## Consequences

Callers can tell problems that need a change (2 and 3) from those that may be worth retrying (1). Renaming does not guarantee that a file survives a power failure. Standard output cannot be undone, so check the exit code before using it.
