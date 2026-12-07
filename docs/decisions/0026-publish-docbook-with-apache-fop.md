# 0026: Publish DocBook with Apache FOP

- **Status:** Accepted (DocBook with FOP is the default way to publish; HTML with Chromium stays for now); Implemented (details)
- **Date:** 2026-12-04

## Context

Sheetfed was made to publish HTML with headless Chromium. [Decision 0024](0024-check-the-finished-pdf.md) found that Chromium can lose text where pages break without an error, and that Chromium cuts content it cannot split. Sheetfed's checks refuse those PDFs, but they cannot make Chromium lay the pages out correctly.

Defence technical publications commonly separate the source, the presentation stylesheets and the publishing tools, and print structured documents through XSL-FO. An open-source pipeline that does this is DocBook 5, the DocBook XSL stylesheets, Saxon and Apache FOP.

A proof of concept published the 1,196 controls of the NIST SP 800-53 catalog from OSCAL, through DocBook and FOP, as a 388-page tagged PDF, with a contents page with page numbers, footnotes, page references and markings on every page. The same DocBook published through HTML and Chromium gave 482 pages with different page breaks, because:

- Chromium cannot leave different space for footnotes on different pages, so every page leaves the space that the page with the most footnotes needs ([decision 0020](0020-page-numbers-and-footnotes.md))
- the HTML route needs its own house style, which drifts from the print stylesheets
- two layout engines give two sets of page breaks and page numbers

## Decision

DocBook 5 is the default document for Sheetfed. A job whose `document` ends in `.xml` or `.dbk` is published with FOP. Other jobs are HTML and are published with Chromium, as before.

FOP lays out each document once. The PDF and Sheetfed's checks use that one layout, so a preview made from it can show the same pages as the PDF.

Sheetfed:

1. Checks that the document is DocBook 5 and that its markings can be printed (see below), and checks its images (see below). It refuses other files that the document refers to, such as included files, videos and text files. The ids that Sheetfed adds, to find each part's pages and the last page, are ones that the document does not have.
2. Validates it against the DocBook 5 schema with Jing. If Jing fails without saying why, publishing fails; it does not count as valid.
3. Turns it into XSL-FO with the DocBook XSL stylesheets, its own default house style, the job's `styles`, which are data ([decision 0028](0028-styles-as-data.md)), then the caller's XSL stylesheets, if any. The page size, margins, markings and page numbers come from the job, in a stylesheet that takes precedence over every imported one, so a style cannot change those settings. A stylesheet can still bring its own page masters, so the finished pages are checked too (step 8).
4. Fixes each space before and after a block at its optimum. FOP 2.10 put the last lines of some pages below the area for the text, into the margin, without a warning, when spaces could shrink.
5. Keeps the document's ids. The DocBook XSL stylesheets put some ids on no element, such as those of titles, links, bold text, paragraphs in footnotes, items of variable lists and members of simple lists. Sheetfed's stylesheet puts each title's id on the title where it heads its part, not in the contents or running headers. For inline elements, and for a few block elements whose templates make whole elements, it puts the id on what the element made, or on an inline or block around it, if that does not have it already. Any id that still has no place, and the id of a table row, for which FOP finds no place, is handled by pointing links, page numbers and bookmarks to it to the nearest element around it that has one, and removing its named destination. Then Sheetfed refuses page numbers and links in the XSL-FO that refer to an id it does not have. FOP prints a blank for such a page number, and makes a link that goes nowhere, without a warning. Jing finds such links in the DocBook, but not ones that a style or Sheetfed itself makes.
6. Lays the pages out with FOP once, then makes the PDF from that layout.
7. Gives FOP only the fonts that the tools and the job supply, and refuses a font family that the XSL-FO names that neither supplies ([decision 0030](0030-every-font-is-supplied.md)). Refuses the job if Saxon, DocBook XSL or FOP reports a problem, such as a style of a font that was not supplied, or a character that the fonts do not have.
8. Checks the finished PDF: every page is the size that the job asks for, turned in the parts that the job turns; every image is on the pages; every font is embedded; the text check ([decision 0024](0024-check-the-finished-pdf.md)) and the visibility check ([decision 0025](0025-check-that-printed-text-can-be-seen.md)) against the XSL-FO that FOP was given; and that each page shows the right marking at the top and bottom, its page number, and nothing else in its margins.
9. Makes the same job give the same bytes ([decision 0009](0009-reproducibility.md)). The tools run in UTC. With `target.date`, every date that FOP writes, in the document information and the XMP metadata, is replaced with that date. FOP's random file identifier is replaced with one made from the rest of the file. Each replacement is the same length, so the PDF's offsets stay valid. A PDF date has whole seconds, so `target.date` cannot have fractions of a second.

The tools are supplied by the caller, like the browser: Java, Saxon HE, Jing, FOP, the DocBook XSL stylesheets, the DocBook schema and the fonts. Sheetfed never looks for them. It records their versions in the PDF's metadata.

### Markings

The job's markings are used as they are for HTML ([decision 0017](0017-pluggable-policies.md)), with the same marking function and policies. Instead of CSS page names, a part of the document chooses one of `markings.pages` with DocBook's own `security` attribute. No Sheetfed markup is needed.

Only the document, and the parts directly inside a set, book or part, start new page sequences, so only they can have a different marking. A marking on anything else, such as a section, must be the same as its part's. A marking that is not in `markings.pages`, and a page in `markings.pages` that no part uses, are refused.

### Images

A `mediaobject` or `inlinemediaobject` can show a PNG, JPEG, GIF or SVG image from the job folder, named by its path, such as `images/logo.png`. Sheetfed:

- refuses paths that could leave the job folder, absolute paths, URLs, and names with characters other than letters, numbers, `.`, `-` and `_`
- reads each image the same way as the job's other files, and copies it into a folder of its own beside the document, so that an image cannot replace Sheetfed's files
- checks the format from the file's first bytes, not its name
- refuses an SVG image that refers to anything outside itself, such as another file, a script, a style sheet or an event handler, because FOP's SVG library could read other files on the computer. An SVG image can refer only to its own parts and to PNG, JPEG or GIF images inside it.
- refuses an SVG image with text of its own, because the text checks cannot find it in the document
- refuses `entityref`, and `format="linespecific"`, which puts the text of another file in the document
- gives FOP each image's text alternative, from its `alt` or `textobject`. The DocBook XSL stylesheets do not, and FOP refuses an image without one in a tagged PDF. Sheetfed asks for an `alt` instead.
- records each image's hash in the metadata ([decision 0023](0023-metadata.md))

### Turned pages

`page.parts` turns the pages of parts of the document, by `xml:id`, such as an appendix of wide tables:

```json
"page": { "size": "A4", "margins": "20mm", "parts": { "appendix-b": { "orientation": "landscape" } } }
```

FOP cannot change the size of the page in the middle of a page sequence, so only parts that start new pages can be turned: the document, and the parts directly inside a set, book or part, as for markings. Anything inside a turned part is turned with it. Sheetfed adds a turned copy of each page master of the DocBook XSL stylesheets, with the width and height swapped and the same margins, and chooses them for those parts. The markings and page numbers are printed in the turned pages' own margins. The finished pages are checked against the turned size.

A table inside a part that is not turned can still be turned on its page with DocBook's `orient="land"`.

### HTML

HTML with Chromium stays, unchanged, until it is decided whether it is still needed. Jobs for DocBook cannot use the settings that only HTML has: `scripts`, `style`, `allowQuirksMode`, `page.border` and `page.padding`.

## Evidence

- The NIST SP 800-53 catalog published through Sheetfed as 385 tagged pages in about 16 seconds, with all checks passing. With the spaces left to shrink, the margin check refused 2 pages; FOP had put a line 5 points below the area for the text.
- The proof of concept's independent check found all 11,320 paragraphs, 1,122 list labels and 184 footnotes of the DocBook in both the FOP and the Chromium PDFs, and the right marking on every page.
- The PDF made from FOP's laid-out pages was identical, pixel for pixel on all 388 pages, to a PDF made directly from the XSL-FO.
- With `target.date`, the catalog gave identical bytes in two runs, one in UTC and one 14 hours ahead of it.
- Sheetfed's own PDF reader reads FOP's PDF 1.4 output. On the catalog, the text check found no false problems, and found a sentence taken out of the laid-out pages.
- Tests show that a style cannot change the page size, the markings or the page numbers, and that text printed in a margin, invalid DocBook, links DocBook XSL cannot write text for, and markings that the pages cannot show are refused.

## Limits

This is **not a guarantee**. In particular:

- The text check compares the PDF with the XSL-FO, not with the DocBook. Text that a stylesheet leaves out, such as with profiling or a template that prints nothing, is not found.
- Included files, and files other than images that the document refers to, are not supported yet.
- The SVG checks look for known ways to refer to other files. They are not a sandbox for SVG from people you do not trust.
- An XSL stylesheet is code. Saxon lets it write files and read any file that the user running Sheetfed can, including into the PDF. So it comes only from the caller, never from the job file. Use only stylesheets that you trust.
- The same bytes need the same job, files, tools, fonts and `target.date`. Another version of Java, Saxon, DocBook XSL, FOP or a font can give other bytes.
- Only one style of marking is supported: the same marking at the top and bottom of each page of a part. Marking each page with the highest marking of its content needs another step.
