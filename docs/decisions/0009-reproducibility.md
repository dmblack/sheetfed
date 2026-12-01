# 0009: Support reproducible output without guaranteeing it

- **Status:** Accepted. The part about not checking PDFs has been replaced by [0020](0020-page-numbers-and-footnotes.md) and [0021](0021-missing-characters-and-unsupported-features.md)
- **Date:** 2026-12-01

## Context

Browser standards aim for interoperability, not an identical appearance. HTML [does not require a particular presentation](https://html.spec.whatwg.org/multipage/rendering.html), and CSS leaves some [line-break](https://www.w3.org/TR/css-text-3/) and [page-break](https://www.w3.org/TR/css-break-3/) choices to the browser.

Skia, Chromium's PDF library, says its [threaded and PDF/A modes](https://github.com/google/skia/blob/aa789d9bd566b9865add4070dc6777b3266c64e9/include/docs/SkPDFDocument.h) are not reproducible. This link is fixed to the Skia revision in the tested Chromium. [Chromium's PDF setup code](https://chromium.googlesource.com/chromium/src/+/refs/tags/156.0.8078.79/printing/common/metafile_utils.cc) does not turn on either mode, but it does add the current time.

## Decision

**Do not guarantee identical output.** Make it as achievable as possible, and be open about how:

- `target.date` replaces the times Chromium adds.
- Automated tests compare repeat runs on the same machine.
- The tests, design decisions, evidence and known limits are public.

Sheetfed checks the laid-out document for content that could be lost [before printing](0019-content-check.md). It does not check finished PDFs or compare page layout between versions. Separate tools can do both, so they do not pass the [mission's](../mission.md) second question. Tests of Sheetfed itself can still inspect PDFs.

It may not be possible to recreate a PDF later. How published documents are kept is outside Sheetfed's scope.

## Evidence

Repeat runs with a fixed date gave identical bytes. The full browser and headless shell, at the same version, produced pages that were pixel-identical at 100 dpi, but their PDF files were different. Output has not been compared between machines.
