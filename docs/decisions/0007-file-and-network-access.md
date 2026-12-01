# 0007: Load files only from the job folder or the caller

- **Status:** Accepted (file sources); Implemented (details)
- **Date:** 2026-12-01

## Decision

Files must be in the job's own folder or supplied by the caller by name. All other page requests are refused. Symbolic links in the job folder cannot lead outside it.

The library takes supplied files as `files`, using paths or contents. The command uses `--file name=path`. A supplied file is used instead of one with the same name in the job folder. A job file cannot choose files outside its folder, and there is no shared folder setting. Missing files and refused requests stop publishing. The included launcher also uses a dead proxy to block traffic that request interception does not handle.

## Evidence

The tests try a fetch, worker, WebSocket and frame. None reached a local server that a control request could reach. An earlier version of this test passed even when the browser did not start. It now requires every attempt to finish.

## Consequences

- Shared fonts and styles must each be supplied by name, including any files that a stylesheet loads.
- Documents and scripts must be trusted. This is not a sandbox for untrusted content. Other network routes, such as WebRTC, have not been tested, so production systems should also block network access from outside the browser.
