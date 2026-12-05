# 0030: Supply every font, and give the fonts, images and glyphs that the pages use

- **Status:** Accepted; Implemented (details)
- **Date:** 2026-12-05

## Context

A program that draws FOP's laid-out pages ([decision 0029](0029-where-each-part-is-printed.md)), such as an editor that shows the pages instead of the source, needs the fonts and images that they use. The intermediate format names a font only by its family, style and weight, such as `Liberation Serif,italic,400`, and an image by its path in the job.

FOP found fonts in two ways: the job's `fonts`, and every font installed on the computer, which it looked for itself. So:

- A caller could not know which font file FOP used for a name. The program that drew the pages had to find the same files itself, and know Sheetfed's default families.
- If a family in a list was not found, FOP went on to the next one without a warning. A style that named a font that was not installed was printed in another font, and the job was not refused ([decision 0026](0026-publish-docbook-with-apache-fop.md), limits).
- The same job could give other pages on a computer with other fonts.

To place each glyph, such a program also read each font's metrics, and applied FOP's glyph spacing. The finished PDF already says where each glyph is.

## Decision

### Every font is supplied

The tools have a list of font files, `fonts`, beside the paths of Java, Saxon, FOP and the rest:

```json
"fonts": [{ "family": "Liberation Serif", "path": "/usr/share/fonts/truetype/liberation/LiberationSerif-Italic.ttf", "style": "italic" }]
```

`weight` is `normal`, `bold` or `100` to `900`, and `style` is `normal`, `italic` or `oblique`; both are `normal` if not given. FOP is given the tools' fonts and the job's `fonts`, by file, and no others. It does not look for fonts on the computer. A job's font replaces a tools' font with the same family, weight and style.

Sheetfed refuses:

- a family that the XSL-FO names that is in neither list, even if FOP would go on to another family after it
- a weight or style of a family that was not supplied, which FOP would print in another style of the family
- a character that the fonts do not have, as before
- a job's font whose weight or style FOP does not have

Generic families, such as `serif`, `sans-serif` and `monospace`, are replaced in the XSL-FO with Sheetfed's default fonts, Liberation Serif, Sans and Mono. FOP printed them with its own fonts, which it does not embed, even though its configuration replaced them, so such a job failed.

[ci/tools.json](../../ci/tools.json) lists the fonts of the default house style from Debian's packages: Liberation Serif, Sans and Mono, and DejaVu Sans for symbols, each in four styles.

### The fonts and images that the pages use

`publishWithLayout` also returns `resources`:

```js
resources.fonts:  [{ id: 'Liberation Serif,normal,400', family, style, weight, name: 'LiberationSerif', sha256, bytes }]
resources.images: [{ id: 'images/logo.png', mediaType: 'image/png', sha256, bytes }]
```

- A font's `id` is how the intermediate format names it. `name` is its PostScript name, as the PDF names it, and `bytes` are the whole file that was supplied, not the subset in the PDF.
- Only the fonts that text is printed in are given. Each is checked against the fonts in the PDF: every font in the PDF must be one of them, and every one of them must be in the PDF.
- An image's `id` is its path in the job, which is the intermediate format's `xlink:href`.

The command line writes them with `--resources <folder>`: each file is written to `fonts/` or `images/`, named by its hash, and `resources.json` lists them, with `file` instead of `bytes`.

### Where each glyph is

`publishWithLayout` also returns `glyphs`, and the command line writes them with `--glyphs <file>`, as `{ "pages": glyphs }`:

```json
[[[[0, 5560], [5560, 2770], null, [8330, 4430]]]]
```

For each page, for each `<text>` element of the intermediate format on that page, in order, and for each character of its text: `[x, advance]`, where its glyph starts and how far it goes, in millipoints, in the text element's own coordinates, as its `x` attribute is. White space is `null`. A program can place each glyph from this without reading the font, and kerning, letter spacing and word spacing are already in it.

They come from the finished PDF, not from the fonts. Sheetfed already matches each character of the laid-out pages to a glyph in the PDF ([decision 0029](0029-where-each-part-is-printed.md), step 2), and refuses the job if any differs. Each glyph's start and end are turned back through the transforms around its text.

## Evidence

- On the NIST SP 800-53 catalog, the intermediate format was identical, byte for byte, with the fonts supplied as with FOP finding them itself. The PDF had the same text and fonts, and differed only in FOP's internal names for the fonts.
- On the catalog, with two landscape parts, the 409 pages used 5 fonts, all in the PDF. They had 1,092,598 glyphs in 70,837 pieces of text, none before the glyph before it in its text. The glyphs were 15.8 MB of JSON, and two runs gave identical bytes.
- In a small document, the first glyph of each piece of text was at its `x`, to the millipoint, and kerned pairs were closer by FOP's glyph spacing.
- The tests check that a family that was not supplied is refused, even with another after it, that a missing italic is refused, that generic families are printed, that a job's font replaces a tools' font, the resources and their hashes, and that every character of every text has a glyph or `null`.

## Limits

This is a guard rail, **not a guarantee**:

- A glyph's position is FOP's, read back from the PDF, so it is as exact as the PDF's numbers, about a millipoint. A character that FOP prints as more than one glyph, or glyphs that it joins, such as in Arabic, cannot be matched, and the job is refused when the layout is asked for.
- Text that is turned, such as in a table with `orient="land"`, has its glyphs' positions along its own line, in its own coordinates, as for upright text. In a small document, the first glyph of each turned piece of text was at its `x` too.
- A font is named by its PostScript name from its name table. Font collections and web fonts, such as WOFF2, are not supported.
- The tools' fonts are not recorded in the PDF's metadata. Their hashes are in `resources`.
- Sheetfed reads the families that the XSL-FO names from its `font-family` properties. A caller's XSL stylesheet that names a family another way, such as with the `font` shorthand property, is not checked: if the family is the only one in its list, FOP warns and the job is refused, but otherwise FOP can print the text in the next family of the list.
