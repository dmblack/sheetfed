# What Sheetfed made from the DocBook example

These files are what Sheetfed wrote for [the example job](../job.json), with every DocBook output requested. They are kept here so that you can see the results without installing anything.

| File | What it is |
| --- | --- |
| [example.pdf](example.pdf) | The published PDF: 6 A4 pages, with a title page, contents, list of tables, chapter and appendix, and no markings |
| [page-3.png](page-3.png), [page-5.png](page-5.png) | Pictures of the contents page and the chapter page, made from the PDF with Poppler. Sheetfed does not make these |
| [marked-page-5.png](marked-page-5.png) | The chapter page published with [the marked job](../marked.json), which adds the marking UNOFFICIAL |
| [layout.json](layout.json) | `--layout`: each page's size and marking, where each part with an `xml:id` is printed, and the part of each structure element |
| [intermediate.xml](intermediate.xml) | `--intermediate`: the pages as FOP laid them out, in FOP's [intermediate format](https://xmlgraphics.apache.org/fop/2.10/intermediate.html) |
| [glyphs.json](glyphs.json) | `--glyphs`: where each glyph of the intermediate format's text is printed |
| [resources/resources.json](resources/resources.json) | `--resources`: the fonts and images that the pages use, by id, with their hashes and files |
| `resources/fonts/` | The five font files that the pages use, named by their SHA-256 hash, and the fonts' licence, [OFL.txt](resources/fonts/OFL.txt) |

In [layout.json](layout.json), every page's marking is `null`, because the job has none. The four parts with an id have these regions:

| Id | Page | x | y | Width | Height | Lines |
| --- | --- | --- | --- | --- | --- | --- |
| `overview` (chapter 1) | 5 | 56.69 | 54.43 | 478.2 | 729.79 | 13 |
| `contents` (its section) | 5 | 56.69 | 132.88 | 386.03 | 651.34 | 10 |
| `settings` (the table) | 5 | 56.69 | 246.56 | 386.03 | 92.66 | 5 |
| `annex` (appendix A) | 6 | 56.69 | 54.43 | 443.22 | 55.1 | 2 |

Lengths are in points, from the top left of the page. The chapter's and the section's regions reach down to the footnote at the bottom of page 5, because the footnote belongs to them. See [Where each part is printed](../../../README.md#where-each-part-is-printed) for what each file contains.

## Make them again

From the top folder of a checkout, with the DocBook tools in [ci/tools.json](../../../ci/tools.json):

```sh
# Regenerate the DocBook PDF and all exports with the caller-supplied tools.
node src/cli.js examples/docbook/job.json examples/docbook/output/example.pdf --tools ci/tools.json \
  --layout examples/docbook/output/layout.json --intermediate examples/docbook/output/intermediate.xml \
  --glyphs examples/docbook/output/glyphs.json --resources examples/docbook/output/resources
pdftoppm -r 60 -f 3 -l 3 -png examples/docbook/output/example.pdf examples/docbook/output/page
pdftoppm -r 60 -f 5 -l 5 -png examples/docbook/output/example.pdf examples/docbook/output/page
node src/cli.js examples/docbook/marked.json marked.pdf --tools ci/tools.json
pdftoppm -r 60 -f 5 -l 5 -png marked.pdf examples/docbook/output/marked-page
```

The jobs set `target.date`; repeatability must be checked in a fixed environment, including the Sheetfed version, operating system, architecture, tools and fonts. The page images also depend on the Poppler version and rendering settings. These examples were made from a checkout with Debian's FOP 2.10, Saxon-HE 9.9.1.5J, DocBook XSL 1.79.2, Java 21 and Liberation fonts 2.1.5, so the PDF's metadata gives Sheetfed's version as `development`. Other environments can produce different layouts or bytes.

The fonts are the Liberation fonts, under the SIL Open Font License 1.1 in [OFL.txt](resources/fonts/OFL.txt). They are not covered by Sheetfed's MIT licence.
