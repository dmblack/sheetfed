# 0025: Check that the printed text can be seen

- **Status:** Accepted (refuse cut off text and text printed over other text); Implemented (details)
- **Date:** 2026-12-04

## Context

[Decision 0024](0024-check-the-finished-pdf.md) checks that all the text is in the finished PDF, but text can be in the PDF and still not be readable. Tests of layouts that cross a page break showed that Chromium:

- slices content that it cannot split, such as an `inline-block`, `inline-flex` or `contain: size` element taller than a page, and draws the lines at the cut on both pages, each cut in half
- moves content with a negative top margin or relative offset after a forced page break onto the page before, where it can be cut in half at the bottom of that page
- moves positioned boxes down with the text that a page break pushes down, so no text was covered because of a page break

The text check refused the sliced content only because the cut lines looked repeated, which did not say what was wrong. The content check in [decision 0019](0019-content-check.md) also allowed lines half a line apart, so the text of an overflowing box could be printed over the next paragraph.

## Decision

After the text check, find where each glyph of the document's text is on its page, and refuse the job if:

- **Cut off:** the middle of a glyph, from its baseline to half its height, is outside the area its clips leave shown, or outside the page. The refusal says which side, and the page. A glyph that is not shown at all is reported as printed outside the part of the page that is shown.
- **Printed over other text:** glyphs of two different pieces of text overlap, from a little below their baseline to about two thirds of their height. Lines closer than about seven tenths of the font size overlap this way.

The positions come from Sheetfed's own PDF reader: each glyph's width from its font, the text and graphics matrices, and each clip as a box. Only text that must be printed is checked. Text that may be hidden, such as text for screen readers or inside `data-sheetfed-allow-hidden`, is not.

These are not counted, so that ordinary documents are not refused: descenders and accents, glyphs of the same piece of text, copies of the same character (shadows and strokes), rotated or slanted text for overlapping, and overlaps of less than 5% of the glyph height or half a point past a clip.

The refusal says that Chromium cuts content it cannot split, and moves content with a negative margin or offset onto the page before a forced break, so that the author knows what to change.

Do not check for text covered by things other than text in the PDF. No layout tested covered text because of a page break, and finding it needs the order, transparency and shape of every fill and image. The content check still finds text covered in the continuous layout.

## Evidence

- Sheetfed's glyph positions matched Poppler's word boxes exactly, in documents with Hebrew, Arabic, Hindi, columns, transforms, strokes, emoji and tables.
- In tests of 30 layouts at page breaks, the check refused the sliced `inline-block`, `inline-flex` and `contain: size` elements, and headings cut by a negative margin after a forced break, as cut off or outside the part of the page that is shown. It refused the overflowing box as printed over the next paragraph. A sliced SVG `foreignObject` was refused as missing text. Headings moved whole onto the page before a forced break were published, because they can be read.
- The 428-page security plan from decision 0024 published at the same 14 margin sizes on both Debian browsers, and was refused at 19 and 20 mm only for its missing text. No text in it was cut off or printed over other text. An OSCAL catalog published at 5 margin sizes.
- On the security plan, the check added about 1 to 1.5 seconds to an 11-second job.
- The tests damage real PDFs, and use layouts that Chromium cuts or prints over other text, to show that they are refused.
- The difficult text in decision 0024, text shadows, strokes, emphasis marks, superscripts and subscripts, and a heading with a line height of 0.85 publish without a refusal.

## Limits

This is **not a guarantee**. The check:

- does not find text covered by a box, image or shadow in the PDF
- counts each clip as a box, so text cut by a rounded or rotated clip may not be found
- checks rotated or slanted text for being cut off, but not for being printed over other text
- does not check text added by CSS, or text that may be hidden
- does not find text printed in the wrong place but still shown, such as a heading moved to the bottom of the page before its section
- uses the advance of each glyph, not its outline, so a glyph that is much wider or narrower than its advance is measured wrongly
