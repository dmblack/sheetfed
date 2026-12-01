# 0011: Define clear results, errors and stop behaviour

- **Status:** Accepted
- **Date:** 2026-12-01

## Decision

- The command uses exit codes 0 (published), 1 (failed), 2 (invalid command, job or finisher setup), 3 (refused by a policy), and 130 or 143 (stopped by SIGINT or SIGTERM).
- The library returns PDF bytes, uses `JobError` and `PolicyError`, and accepts an `AbortSignal`.
- Unknown job fields are errors, so a misspelt `markings` cannot produce an unmarked PDF.
- The command saves to a temporary file and then renames it. Messages go to standard error, so `-` can write only the PDF to standard output.
- The first stop signal cleans up, and a second exits immediately.
- One time limit covers the whole job: policies, connecting to the browser, printing and finishers. The default is 120 seconds. Use `--timeout` in the command, or `timeout` in the library, to change it. Policies do not receive the stop signal. Finishers do, and get up to 2 seconds to clean up.
- The command always exits when the job ends, even if a policy or finisher is still running.

## Evidence

Testing found that stopping a job left its browser profile behind, and that a failed save could damage an existing PDF. Both are fixed and have tests.

## Consequences

JavaScript that never pauses blocks Node, so the time limit cannot stop it. Run Sheetfed under an external time limit if you use policies or finishers that you do not trust. Programs that a finisher starts must be stopped by that finisher.

Callers can tell problems that need a change (2 and 3) from those that may be worth retrying (1). Renaming does not guarantee that a file survives a power failure. Standard output cannot be undone, so check the exit code before using it.
