# 0029: Give where each part of a DocBook document is printed

- **Status:** Accepted (regions for each part with an id, from FOP's one layout; FOP's own intermediate format for drawing the pages); Implemented (details)
- **Date:** 2026-12-04

## Context

An editor can show the published pages instead of the source. A user selects printed text, edits the source of that part, and publishes again. To do this, the editor needs to know which part of the source each point on a page comes from.

The public interface returned only the PDF. A PDF does not say which part of the source its text comes from. A tagged PDF has structure, but FOP does not put the source's ids in it. Searching the PDF for the source's text is not reliable, because the same text can be printed in many places, and generated text, such as numbers and labels, is not in the source.

FOP lays out each DocBook document once ([decision 0026](0026-publish-docbook-with-apache-fop.md)). Its laid-out pages, in its intermediate format, have:

- a structure for each page sequence that follows its `fo:flow` element by element, leaving out only markers, leaders and table columns
- for each piece of text and each image, a reference to its place in that structure

## Decision

`publishWithLayout(job, options)` returns `{ pdf, layout }`. The command line writes the layout as JSON with `--layout <file>`. It is only for DocBook documents.

```json
{
  "pages": [{ "page": 1, "width": 595.28, "height": 841.89, "marking": null }],
  "regions": [{ "id": "ac-2", "page": 14, "x": 56.7, "y": 92.1, "width": 481.9, "height": 310.4,
                "lines": [{ "x": 56.7, "y": 92.1, "width": 120.3, "height": 14.2 }] }]
}
```

- Lengths are in points, from the top left of the page. Pages are numbered from 1, as in the PDF.
- `marking` is the name of the page in `markings.pages` that the page uses, or `null` for the usual marking or no markings.
- There is one region for each id on each page that it is printed on. It covers the lines of that part, and of every part inside it, on that page. A part that is printed on three pages has three regions.
- Only the document's own `xml:id`s are given, not ids that Sheetfed or the DocBook XSL stylesheets add.

Sheetfed links each piece of printed text to the source in three steps, none of which compares the text itself:

1. Each piece of text and each image on FOP's laid-out pages refers to a place in the structure. That place is an element of the XSL-FO, and the nearest element around it with one of the document's ids gives its part. Text with no id around it belongs to the part that its page sequence prints, such as a chapter, because the DocBook XSL stylesheets put a chapter's id only on its title. Text in a page sequence without a part of its own, such as the contents, belongs to the document. The ids around that one come from the document.
2. Each page of FOP's laid-out text must have the same characters, in the same order, as the same page of the finished PDF, without white space. Each character is matched to a glyph in the PDF, which says where it is. If any character differs, the job is refused, so a region cannot be given to the wrong part.
3. The glyphs of each piece of text are joined into lines, and the lines of each id on each page into a region. Pieces that share at least half their height are on the same line.

Images are placed where FOP laid them out, and belong to their part in the same way.

### FOP's laid-out pages

`publishWithLayout` also returns `intermediate`: FOP's intermediate format, the pages that the PDF was made from, as FOP wrote them. The command line writes it with `--intermediate <file>`. It has every piece of text with its font, size, colour and glyph spacing, and every border, rule, clip, image, link and id. A program can draw the pages from it, such as an editor that shows each piece of text as an element it can select, without reading the PDF back.

Sheetfed gives FOP's own documented format, unchanged, rather than a format of its own, so that callers use a format that FOP defines and that has the same pages as the PDF by construction. Its text is checked against the finished PDF, as in step 2. Images are named by their paths in the job, and it has no dates, so the same job gives the same bytes.

The link from each piece of text and each image to its place in the structure, `foi:struct-ref`, is in a namespace that FOP calls internal. So that callers do not depend on it themselves, the layout also has `structure`: for each such place, the nearest of the document's ids around it.

```json
"structure": { "14": "ac-2", "15": "ac-2_smt.a" }
```

## Evidence

- On the NIST SP 800-53 catalog, all 1,424 of the document's ids had regions, 2,567 in all, across 385 pages. Every character on every page matched the PDF.
- On a sample page, every word that Poppler found was inside a region, except for the header and footer.
- The layout added about 1 second to a 17-second job.
- With two landscape parts, the catalog's 409 pages gave a 10.6 MB intermediate file, about the size of the PDF, and 1.2 MB compressed. Two runs gave identical bytes. The structure map had 30,695 places, 523 kB of JSON.
- The tests check regions across pages against Poppler's word boxes, that two cells with the same text get their own regions, that a PDF with two letters swapped is refused, and that images are in the layout.

## Limits

This is a guard rail, **not a guarantee**:

- A region is the box around its glyphs, not the exact shape of the text. Regions of parts next to each other can overlap where lines are uneven. A line's glyph box is an estimate of the font's height, and can differ from another reader's by a little.
- Text in headers and footers, and text without any id around it, has no region. An id on an element that prints no text, such as an empty `anchor`, has no region either.
- Sheetfed keeps the ids that the DocBook XSL stylesheets would put on nothing for titles, inline elements and a few block elements (see [decision 0026](0026-publish-docbook-with-apache-fop.md), step 5). An id on another element that the stylesheets drop has a region only through the ids inside it; the tests found none left.
- Generated text, such as a chapter's number, a list's labels or a contents entry, belongs to the part that it is printed for. Contents entries belong to the document, not to the parts they name.
- A stylesheet that moves text to another part of the XSL-FO, or prints it in another order, can give it to another part. The text check still finds missing and repeated text ([decision 0024](0024-check-the-finished-pdf.md)).
- Regions are upright boxes. A table turned with `orient="land"` gives boxes around its turned lines.
- HTML documents have no layout, because Chromium gives no structure that links its pages to the document.
- The intermediate format is FOP's, so another version of FOP can change it. To draw it exactly, a program needs the same fonts, which it names by family, style and weight, and must apply FOP's glyph spacing. `resources` gives those fonts, and `glyphs` where each glyph is printed ([decision 0030](0030-every-font-is-supplied.md)). It is of the pages before the finishers run.
