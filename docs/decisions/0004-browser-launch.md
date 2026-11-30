# 0004: Start Chromium with a private pipe, temporary profile and sandbox

- **Status:** Implemented
- **Date:** 2026-12-01

## Decision

The included launcher:

- starts a new browser for each job, with a temporary profile
- connects through a pipe instead of opening a network port
- leaves Chromium's sandbox on and never uses `--no-sandbox`
- uses `--password-store=basic`, so Chromium does not use the desktop keyring.

Prefer `chromium-headless-shell`, and keep testing the full browser too.

## Evidence

Tested with Debian's 156.0.8078.79 packages:

- The small example took 432-464 ms with the full browser and 173-215 ms with the headless shell (five runs each).
- Over SSH with no display and a locked GNOME keyring, page loads in the full browser stalled. Cutting off D-Bus or using the keyring flag fixed this. The exact call inside Chromium was not traced.
- The headless shell did not stall without the flag.

Tested in the test container with Debian's 156.0.8078.114 packages: renderer processes in both browsers had a separate user namespace and an active seccomp filter. Some other processes, including the GPU process, did not.

## Consequences

- The flag protects saved browser data less strongly. This is acceptable only because each profile is temporary and has no saved sign-ins.
- SIGKILL or a second stop signal can leave a profile behind, so production systems must clear their temporary folder.
