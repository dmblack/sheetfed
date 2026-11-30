# 0009: Promise reproducible output only for a tested setup

- **Status:** Proposed
- **Date:** 2026-12-01

## Context

Browser standards aim for interoperability, not an identical appearance. HTML [does not require a particular presentation](https://html.spec.whatwg.org/multipage/rendering.html), and CSS leaves some [line-break](https://www.w3.org/TR/css-text-3/) and [page-break](https://www.w3.org/TR/css-break-3/) choices to the browser.

Skia, Chromium's PDF library, says its [threaded and PDF/A modes](https://github.com/google/skia/blob/aa789d9bd566b9865add4070dc6777b3266c64e9/include/docs/SkPDFDocument.h) are not reproducible. This link is fixed to the Skia revision in the tested Chromium. [Chromium's PDF setup code](https://chromium.googlesource.com/chromium/src/+/refs/tags/156.0.8078.79/printing/common/metafile_utils.cc) does not turn on either mode, but it does add the current time.

## Decision

| Level | Scope | Status |
| --- | --- | --- |
| Same content | Every job | Input checks only; the finished PDF is not checked |
| Same layout, within a set tolerance | Tested setups, especially for Chromium updates | Not built |
| Same bytes | One fixed setup | Repeat runs are tested on one machine |

`target.date` replaces the times Chromium adds. It may not be possible to recreate a PDF later. How published documents are kept is outside Sheetfed's [scope](../mission.md).

## Evidence

Repeat runs with a fixed date gave identical bytes. The full browser and headless shell, at the same version, produced pages that were pixel-identical at 100 dpi, but their PDF files were different. Output has not been compared between machines.
