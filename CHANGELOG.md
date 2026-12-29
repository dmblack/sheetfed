# Changelog

Each release lists the commits since the release before it. A pre-release, such as 2026.12.5-rc.1, lists those since the last tag, and a release those since the last release that was not a pre-release.

## 2026.12.29-rc.2 (2026-12-29)

Changes since 2026.12.29-rc.1.

This candidate includes the optional, independently validated DocBook PDF/A-1b, PDF/A-2b and PDF/A-3b support introduced in the unpublished 2026.12.29-rc.1 draft. See its section below for the other changes since the last published candidate.

- [f414423](https://github.com/dmblack/sheetfed/commit/f414423) docs: record the PDF/A inventory candidate finding
- [26c90e6](https://github.com/dmblack/sheetfed/commit/26c90e6) fix: record tested veraPDF in release inventory

## 2026.12.29-rc.1 (2026-12-29)

Changes since 2026.12.22-rc.1.

- [516e08e](https://github.com/dmblack/sheetfed/commit/516e08e) feat: support independently validated DocBook PDF/A
- [70041bb](https://github.com/dmblack/sheetfed/commit/70041bb) docs: note what Ubuntu 24.04 needs for the npm package
- [d23cd49](https://github.com/dmblack/sheetfed/commit/d23cd49) docs: print through XSL-FO because it is made for pages (0038)
- [601154d](https://github.com/dmblack/sheetfed/commit/601154d) Accept empty PDF text strings

## 2026.12.22-rc.1 (2026-12-22)

Changes since 2026.12.9-rc.1.

- [46ca901](https://github.com/dmblack/sheetfed/commit/46ca901) feat: support built-in DocBook watermark presets

## 2026.12.9-rc.1 (2026-12-09)

Changes since 2026.12.8-rc.2.

- [fc661d5](https://github.com/dmblack/sheetfed/commit/fc661d5) fix: preserve filesystem semantics for output parent segments
- [b5f9f0c](https://github.com/dmblack/sheetfed/commit/b5f9f0c) test: give DocBook rejection cases independent deadlines
- [e47cf70](https://github.com/dmblack/sheetfed/commit/e47cf70) fix: reject aliased outputs and decode BOM job scripts
- [3207d27](https://github.com/dmblack/sheetfed/commit/3207d27) test: add a full NIST OSCAL catalog render fixture
- [248461c](https://github.com/dmblack/sheetfed/commit/248461c) feat: configure Java heaps and preserve memory diagnostics

## 2026.12.8-rc.2 (2026-12-08)

Changes since 2026.12.8-rc.1.

- [8927460](https://github.com/dmblack/sheetfed/commit/8927460) fix: disable shared FOP font caching for DocBook jobs

## 2026.12.8-rc.1 (2026-12-08)

Changes since 2026.12.7-rc.1.

- [5336d86](https://github.com/dmblack/sheetfed/commit/5336d86) docs: explain publishing routes and add rendered DocBook examples

## 2026.12.7-rc.1 (2026-12-07)

The first release.

- [f7acde0](https://github.com/dmblack/sheetfed/commit/f7acde0) test: give FOP style rejections separate deadlines
- [89b6cb3](https://github.com/dmblack/sheetfed/commit/89b6cb3) docs: separate candidate and stable release validation
- [1f4e768](https://github.com/dmblack/sheetfed/commit/1f4e768) docs: record desktop validation for the first candidate
- [c65d27e](https://github.com/dmblack/sheetfed/commit/c65d27e) docs: record verified release rehearsal
- [c4122af](https://github.com/dmblack/sheetfed/commit/c4122af) test: allow normal browser budget for network isolation
- [e60eccf](https://github.com/dmblack/sheetfed/commit/e60eccf) test: isolate finisher deadlines from browser startup
- [2fe4f2c](https://github.com/dmblack/sheetfed/commit/2fe4f2c) ci: rehearse release artifacts and require distribution checks
- [46c438f](https://github.com/dmblack/sheetfed/commit/46c438f) fix: enforce publishing, release and job input contracts
- [655523f](https://github.com/dmblack/sheetfed/commit/655523f) docs: record the first passing tests of the distributions on Windows
- [72b9699](https://github.com/dmblack/sheetfed/commit/72b9699) test: run every test on Windows, and count a word as hidden below 40% of the usual ink
- [21a9c82](https://github.com/dmblack/sheetfed/commit/21a9c82) test: run the HTML tests on Windows: its temporary folder, its fonts and its line endings
- [5c3a5b9](https://github.com/dmblack/sheetfed/commit/5c3a5b9) build: try a failed download of a distribution's part twice more
- [a75286f](https://github.com/dmblack/sheetfed/commit/a75286f) test: read Poppler's text with Unix line endings, as it gives CR LF on Windows
- [fdafced](https://github.com/dmblack/sheetfed/commit/fdafced) feat: make self-contained Linux and Windows distributions, with an inventory
- [e5510b0](https://github.com/dmblack/sheetfed/commit/e5510b0) feat: run FOP and Jing from their jars, so the DocBook tools need no shell scripts
- [6782002](https://github.com/dmblack/sheetfed/commit/6782002) build!: release an npm package, with make release and a rollup changelog
- [7ab5300](https://github.com/dmblack/sheetfed/commit/7ab5300) feat: supply every font, and give the fonts, images and glyphs that the pages use
- [dd9260f](https://github.com/dmblack/sheetfed/commit/dd9260f) feat: give FOP's intermediate format, and the part of each place in its structure
- [c79f867](https://github.com/dmblack/sheetfed/commit/c79f867) fix: keep ids that the DocBook XSL stylesheets put on nothing, and link to the rest
- [3ce122e](https://github.com/dmblack/sheetfed/commit/3ce122e) fix: remove named destinations that FOP cannot resolve, however they are written
- [dab786b](https://github.com/dmblack/sheetfed/commit/dab786b) feat: give where each DocBook part is printed, and add images, landscape parts and styles as data
- [d5ad226](https://github.com/dmblack/sheetfed/commit/d5ad226) docs: keep DocBook XSL and FOP for print, and propose styles as data
- [96730d1](https://github.com/dmblack/sheetfed/commit/96730d1) fix: check DocBook page sizes and references, and give the same bytes
- [20f2b5f](https://github.com/dmblack/sheetfed/commit/20f2b5f) feat: publish DocBook with Apache FOP
- [b505b5c](https://github.com/dmblack/sheetfed/commit/b505b5c) feat: refuse text that is cut off or printed over other text
- [bb963ad](https://github.com/dmblack/sheetfed/commit/bb963ad) fix: allow text shadows, strokes and emphasis marks in the text check
- [a42b694](https://github.com/dmblack/sheetfed/commit/a42b694) feat: refuse PDFs with missing, repeated or uncheckable text
- [685a8a9](https://github.com/dmblack/sheetfed/commit/685a8a9) build: add a pre-commit hook that runs every test on each browser
- [a4adf07](https://github.com/dmblack/sheetfed/commit/a4adf07) ci: run the tests on GitHub only when preparing a release
- [88eb403](https://github.com/dmblack/sheetfed/commit/88eb403) feat: record how each PDF was made in its metadata
- [f19fa8d](https://github.com/dmblack/sheetfed/commit/f19fa8d) test: split two long tests so slow runners stay within the time limit
- [08c5014](https://github.com/dmblack/sheetfed/commit/08c5014) docs: use an UNOFFICIAL marking in the basic example
- [45c9573](https://github.com/dmblack/sheetfed/commit/45c9573) feat!: read text encodings, refuse quirks mode and centre markings
- [96cfb73](https://github.com/dmblack/sheetfed/commit/96cfb73) ci: add a release workflow for date-tagged versions
- [f731dd0](https://github.com/dmblack/sheetfed/commit/f731dd0) feat!: add contents page numbers and footnotes, and close more gaps
- [5fd20d9](https://github.com/dmblack/sheetfed/commit/5fd20d9) feat!: support markings for each page and check headers and footers
- [6c78335](https://github.com/dmblack/sheetfed/commit/6c78335) feat!: refuse lost content and make markings and policies pluggable
- [98d1149](https://github.com/dmblack/sheetfed/commit/98d1149) feat!: focus on publishing only and remove target.conformance
- [ddbfcc5](https://github.com/dmblack/sheetfed/commit/ddbfcc5) docs: use the MIT licence and record project scope
- [30f77e9](https://github.com/dmblack/sheetfed/commit/30f77e9) chore: name the project Sheetfed
- [4bc2d77](https://github.com/dmblack/sheetfed/commit/4bc2d77) docs: record design decisions and release checklist
- [0b30d4d](https://github.com/dmblack/sheetfed/commit/0b30d4d) build: add single binary and GitHub checks
- [6de0840](https://github.com/dmblack/sheetfed/commit/6de0840) feat: publish HTML to PDF with headless Chromium
- [b049525](https://github.com/dmblack/sheetfed/commit/b049525) chore: start repository
