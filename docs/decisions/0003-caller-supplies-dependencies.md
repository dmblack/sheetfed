# 0003: Let the caller supply every dependency

- **Status:** Accepted
- **Date:** 2026-12-01

## Decision

The core has no npm dependencies. The caller supplies the document, fonts, styles, scripts, attachments, finishers and browser. The browser is a function that returns a DevTools connection, so the core never starts a program. `src/chromium.js` is an optional launcher.

Finishers are code, so a job file cannot name them. A job can name scripts, but they run inside the browser page.

## Consequences

- The core stays small, and each part can be replaced and tested separately.
- Callers choose, update and license their own dependencies.
- A custom browser connection must provide its own isolation. Only the included launcher has been tested with a real browser.
- One exception: Chromium ignored a font supplied for its print header and footer, so markings use a font installed on the host.
