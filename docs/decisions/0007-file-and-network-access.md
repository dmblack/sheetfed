# 0007: Load files only from the job folder or the caller

- **Status:** Accepted (file sources); Implemented (details)
- **Date:** 2026-12-01

## Decision

Files must be in the job's own folder or supplied by the caller by name. All other page requests are refused. Symbolic links in the job folder cannot lead outside it.

The library takes supplied files as `files`, using paths or contents. The command uses `--file name=path`. A supplied file is used instead of one with the same name in the job folder. A job file cannot choose files outside its folder, and there is no shared folder setting. Missing files and refused requests stop publishing. The included launcher also uses a dead proxy to block traffic that request interception does not handle.

All content is supplied to Sheetfed, so it never needs a network connection. WebRTC bypasses the proxy, so the core removes it from every page and frame, including with custom browsers. The launcher also turns off its direct UDP traffic.

## Evidence

The tests try a fetch, worker, WebSocket and frame. None reached a local server that a control request could reach. An earlier version of this test passed even when the browser did not start. It now requires every attempt to finish.

WebRTC first reached UDP servers on loopback and on the test machine's own network address. The full browser and headless shell each needed a different setting to stop it, so the launcher uses both. Chromium accepted a content security policy for WebRTC, but it did not block the traffic. After the changes, neither browser reached the servers with WebRTC, WebTransport, beacons, pings, event streams, shared workers, pop-ups, forms, video, or preloading and prerendering links. The WebRTC layers have separate automated tests. The other routes were tested by hand. All the automated tests also pass in a test container with no network.

## Consequences

- Shared fonts and styles must each be supplied by name, including any files that a stylesheet loads.
- Documents and scripts must be trusted. This is not a sandbox for untrusted content. Other network routes could exist, so production systems should also block network access from outside the browser.
