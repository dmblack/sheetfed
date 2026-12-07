# 0024: Check the text in the finished PDF

- **Status:** Accepted (refuse missing, repeated and uncheckable text); Implemented (details)
- **Date:** 2026-12-03

## Context

The content check in [decision 0019](0019-content-check.md) measures one continuous layout before Chromium splits it into pages, so it cannot see what happens at page breaks. A real 11.3 MB security plan published as 428 pages with no error, but Chromium had lost text at some page breaks. This happened at 19 and 20 mm margins, but not at 14 other margin sizes. Poppler and Ghostscript found the same missing text, and the pages looked almost normal. paged.js lost none of the text checked, but repeated some. Losing text is not an acceptable risk.

## Decision

After the final print, read the text back out of the PDF and compare it with the text that should be printed. Refuse the job if any text is missing, printed more than once, or cannot be checked. This is an invalid job (exit code 2), like the content check.

- **What should be printed:** the content check records each piece of document text that is laid out and shown on a page, with its page kind's print styles. Text that may be hidden, such as text for screen readers or inside `data-sheetfed-allow-hidden`, may be missing. Text in table headers and footers, and in fixed elements that are allowed, may repeat on each page.
- **What was printed:** Sheetfed's own PDF reader decodes each drawn glyph with the font's character map, or with the `ActualText` that Chromium adds where glyphs do not each have their own characters, such as in Hindi and small capitals. Chromium's tagged PDF links each piece of text to the drawn text on every page it is on, so text that continues on the next page is joined again. Text without a link, such as text hidden from screen readers, is compared in runs. Text outside every clip is in the page margins and is not used.
- **Text effects:** Chromium draws each `text-shadow` and `-webkit-text-stroke` as another copy of the text, and `text-emphasis` marks as more text. The content check counts the copies that each piece of text should have, and only that text may have them.
- **Comparison:** letters, numbers, punctuation and symbols are compared. Spaces, dashes and case are ignored, because hyphenation, line breaks and `text-transform` change them. The order of the characters within a piece is ignored, because Chromium draws some scripts, such as Hebrew and Arabic, in a different order. Each copy counts, so one lost copy of repeated text is found.
- **Uncheckable text:** a glyph without known characters is refused, because its text cannot be compared. Chromium prints content with a CSS `filter` or `-webkit-box-reflect` as an image, so its text is refused with that reason unless it may be hidden.

Use Sheetfed's own reader rather than Poppler or another program, so that the check needs nothing more at run time. The tests compare it with Poppler.

Do not try to avoid the loss by changing the document's margins or break rules. That would change the document without telling anyone. The refusal says that different margins, or removing `orphans`, `widows` or break rules near the text, can avoid it. Those changes stopped the loss in the security plan.

## Evidence

- On the security plan, with both Debian browsers, the check refused 19 and 20 mm margins and allowed the 14 other sizes tested, which matches the earlier findings. At 20 mm it found 122 missing pieces out of 17,419. For every one, Poppler found the same number of copies in the PDF as Sheetfed's reader, and for nearly all of them that number was lower than in the document. A few short pieces that the plan repeats many times cannot be told apart, so the check can name a different copy from the one that was lost.
- An OSCAL catalog published at the 5 margin sizes tested, including 19 and 20 mm.
- The tests damage real PDFs from Chromium and show that Sheetfed refuses them: text removed from a page, from a paragraph that continues on the next page and from Hindi text, lines and parts of lines printed twice, and glyphs whose characters cannot be found.
- Text in Hebrew, Arabic, Hindi, Tamil and Thai, `text-transform`, small capitals, hyphenation and soft hyphens, `::first-letter`, text added by CSS, columns, flex and grid order, floats, absolute positions, repeated table headers and footers, text shadows, strokes and emphasis marks, SVG `<use>`, table cells across pages, forced page breaks, SVG text, shadow DOM, form controls and transparency all publish without a refusal.
- On the 428-page security plan, the check added about 1 second to a 10-second job.

## Limits

This is **not a guarantee**. The check:

- cannot find a lost space or dash, or characters swapped within one piece of text
- does not check text that CSS adds, such as list numbers, `::before` and `::after`, or page headers and footers, and that text can hide the loss of identical short text, such as a single number
- does not check form values, text in images, canvases or frames, or text added by finishers
- can take a line printed twice for a shadow or stroke, in text that has them
- does not check that printed text can be seen. [Decision 0025](0025-check-that-printed-text-can-be-seen.md) checks for text that is cut off or printed over other text.
- depends on Chromium's tagged PDF to join text across pages. If the tags are wrong, it refuses the job rather than allowing it.

It can also refuse a document that printed correctly, for example in a script whose glyphs Chromium maps in a way the reader does not expect.
