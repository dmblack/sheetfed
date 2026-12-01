# 0019: Refuse to publish when content could be lost

- **Status:** Accepted (guard rails without guarantees); Implemented (details)
- **Date:** 2026-12-01

## Context

Chromium can cut off wide content without an error. Losing text this way is not an acceptable risk, including in wide tables. Sheetfed needs guard rails, but cannot promise to catch every problem.

## Decision

Check every document after layout scripts finish and before printing. If content could be lost, covered or hard to read, refuse the job, list the problems and do not create a PDF. This is an invalid job (exit code 2), because the document must be changed.

The check uses print styles and the content width of each kind of page. It looks for:

- content that is too wide or off the page, including wide tables, long words, images and text added by CSS
- content cut off by scrolling, hidden, collapsed or fixed-height boxes, ellipses, line limits or paint containment
- text covered by another painted element, and text on top of other text
- `position: fixed` elements
- closed `details`, form fields too small for their text, and content that cannot be checked, such as frames and text with `clip-path` or a mask.

The check cannot be turned off for a whole job. Authors can add `data-sheetfed-allow-hidden` to an element to skip it and everything inside it. Text hidden from print, or meant only for screen readers, is allowed.

This belongs in the core under the [mission's](../mission.md) three questions. It controls what is printed, needs to run between layout and printing, and adds no dependencies or subject rules.

## Evidence

- The check was compared with the text and visible ink in PDFs made without it, using the full browser. It refused every layout that lost, hid or overlapped text in the first group of 26 risky layouts, with and without paged.js. In a separate group of 23 layouts, it allowed the 20 ordinary layouts and refused the three that lost or covered text.
- A second set of tricky layouts found gaps. Text added by CSS is now checked. A separate test found that the check missed a box covering its own parent's text, which is also fixed.
- On some wide tables, Chromium kept all the text by shrinking the **whole document**. In one test, paragraph text went from 13.3 to 8.9 points high. The check refuses content that is too wide, even when Chromium could shrink it to fit.
- On an 834-page document, the check added about 1.5 seconds to a 4.7-second job.
- The automated tests cover 37 refused and 17 allowed layouts. The layout tests also compare the finished PDF with the expected text. They pass on Debian's full browser and headless shell.

## Limits

This is **not a guarantee**. The check can miss:

- text covered by a shadow, or the same colour as its background (both were confirmed)
- text inside images or a canvas, and text in page headers, footers and markings
- absolutely positioned text added by `::before` or `::after`
- repeated text, or changes made by page scripts during printing or by finishers
- unusual layouts, page rules or cascade layers that Chromium prints differently from the measured layout.

It can also refuse a document that would have printed correctly. The attribute skips checks, so only use it for content that can safely be lost or that does not cover anything important.
