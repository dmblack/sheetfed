# 0005: Use Chromium's page layout, with paged.js optional

- **Status:** Implemented
- **Date:** 2026-12-01

## Decision

Use Chromium's CSS `@page` support for margins, borders and page numbers. Callers can supply paged.js or another layout script. Printing waits for `window.publishReady`.

Do not use `position: fixed` for page headers.

## Evidence

- Native pages and paged.js 0.4.3 each produced four pages containing all 90 test paragraphs. On the page compared visually, neither had overlapping content.
- A `position: fixed` header covered part of the content.
- paged.js has more named page sizes, but no locale setting was found.

## Consequences

Callers choose the page size. paged.js was checked by hand with the full browser and is not in the automated tests.
