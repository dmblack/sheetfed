# 0020: Add contents page numbers and footnotes

- **Status:** Accepted (requirement); Implemented (details)
- **Date:** 2026-12-01

## Context

Documents need page numbers in their table of contents, and footnotes. Chromium does not support either, and only knows the pages after printing. Content must not print behind a footnote.

## Decision

- **Page numbers:** `data-sheetfed-page` on a link adds the page number of its target. Sheetfed prints the document, reads the page from the PDF, adds the number and prints again until nothing changes. The target must be a block with text or an image.
- **Footnotes:** text in `data-sheetfed-footnote` becomes a numbered note at the bottom of the page that refers to it. Notes are real content, so they can have formatting, links and accessibility tags. Every page leaves the same space, which is enough for the largest group of notes.

Sheetfed checks the PDF and refuses the job if:

- page numbers or footnotes still move after 10 attempts, or move in the final version
- with the notes hidden, any text or image is in the space where notes will be printed
- a note is not on the same page as its reference, or is outside its space
- the notes on a page need more than half of it
- the margins of a page are unclear, or the page counter has been changed while page numbers are used.

This belongs in the core under the [mission's](../mission.md) three questions. It controls printing, needs to run between prints, and adds no dependencies or subject rules.

## Evidence

- Space on each page was left free by ordinary layouts. Floats, tall inline blocks, tall pictures, fixed-size boxes and positioned text could still print in it. This led to the check with the notes hidden.
- On A4, adding up exact page heights put notes about 445 points too high by page 900. Rounding each page height up to a whole pixel fixed this. It was then tested on a 300-page document and on four other page sizes.
- If a raised reference was on the first line of a page, its link target could give the page before, or be missing. Its link area could be on both pages, and in a paragraph that crossed pages, the area could be in the wrong place. The PDF's structure tree connects each link to its printed text, so Sheetfed uses that instead. In 2,000 references across six layouts, it never gave only a wrong page in either browser. In 15 cases, all with numbers raised outside their line, it gave the right page and the page before. Sheetfed refuses these jobs because the page is not clear. Its default style avoids this.
- The automated tests find every word in the finished PDFs. They cover tables, grids, columns, lists, landscape pages, different first, left and right pages, and different markings on different pages.
- Page-margin notes were also tried. They could only contain plain text, and the bottom margin has one row of boxes, which markings and page numbers already use.

## Limits

- Long footnotes cannot continue on the next page. Every page leaves space for notes, even if it has none.
- The check with the notes hidden covers text and images, but not lines, borders or shapes.
- References cannot be in table headers or footers, links or shadow DOM. Page numbers are not supported in shadow DOM.
- To use footnotes, `<html>` and `<body>` must be normal blocks. `<body>` cannot have top padding, or a top or bottom border. `<html>` cannot have vertical padding, borders or margins.
- Printing more than once takes longer. A 656-page document with contents page numbers and 250 footnotes took 19.9 seconds. A 634-page version without them took 6.6 seconds.
- Chromium's click area for a reference can still be in the wrong place when its paragraph crosses pages.
- The page number is the position of the page in the PDF.
- Sheetfed only reads the kind of PDF that Chromium makes. If a Chromium update changes the format, jobs are refused until the reader is updated. This applies to every job, because it is also used to find [missing characters](0021-missing-characters-and-unsupported-features.md).
