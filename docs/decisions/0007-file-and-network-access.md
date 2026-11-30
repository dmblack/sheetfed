# 0007: Load only files from the job folder

- **Status:** Implemented
- **Date:** 2026-12-01

## Decision

Page requests are answered from the job folder or refused. Symbolic links cannot lead outside that folder. Missing files and refused requests stop publishing. The included launcher also uses a dead proxy to block traffic that request interception does not handle.

## Evidence

The tests try a fetch, worker, WebSocket and frame. None reached a local server that a control request could reach. An earlier version of this test passed even when the browser did not start. It now requires every attempt to finish.

## Consequences

Documents and scripts must be trusted. This is not a sandbox for untrusted content. Other network routes, such as WebRTC, have not been tested, so production systems should also block network access from outside the browser.
