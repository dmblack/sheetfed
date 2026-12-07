# Sheetfed

Publishes a DocBook 5 document to PDF with Apache™ FOP, or an HTML document with headless Chromium™.

It is a thin layer with no npm runtime dependencies. The caller supplies everything else: the publishing tools or browser, document, fonts, stylesheets, layout scripts, attachments and PDF tools. It knows nothing about where the document came from or what it contains.

Sheetfed only publishes. It does not convert source content, or store, archive or otherwise manage documents. See the [mission](docs/mission.md) for its scope and why it exists.

**Status:** working prototype preparing its first release candidate. The source and installed package passed with Chromium and Chromium headless shell, and the Linux and Windows distributions passed their native checks. See the [recorded rehearsal evidence](docs/decisions/0037-rehearse-releases-and-require-distributions.md#verification) for the exact tested source and scope. The job format may change. See the [design decisions](docs/decisions/README.md) and [release checklist](docs/release-checklist.md).

## Install

Releases require an npm package plus self-contained Linux x64 and Windows x64 distributions, attached to the same [GitHub release](https://github.com/dmblack/sheetfed/releases). The platform distributions include Node and the DocBook tools and fonts; HTML still needs a caller-supplied Chromium. The complete release rehearsal passed, including native Linux and Windows tests, assembly and independent provenance verification. A Windows 11 x64 DocBook sample also matched the Linux reference; clean desktop installation, paths containing spaces and optional desktop exports remain RC validation work. See the [recorded evidence](docs/decisions/0037-rehearse-releases-and-require-distributions.md#verification) and [packaging and releasing](docs/releasing.md).

The first candidate's download URL below becomes available when that RC is published. The npm package is not on the npm registry. It needs Node 26 or later, and has no dependencies:

```sh
npm install https://github.com/dmblack/sheetfed/releases/download/2026.12.7-rc.1/sheetfed-2026.12.7-rc.1.tgz
```

Then use `npx sheetfed` for the command line, and `import { publish } from 'sheetfed'` for the library, with `sheetfed/fop`, `sheetfed/chromium` and `sheetfed/markings`. The examples below run from a checkout of the source instead. See [packaging and releasing](docs/releasing.md).

## Use

A job whose document ends in `.xml` or `.dbk` is DocBook, and needs `--tools`, or a tools file in `SHEETFED_TOOLS`. Any other document is HTML, and needs `--browser`.

```sh
node src/cli.js report/job.json out.pdf --tools ci/tools.json            # DocBook
node src/cli.js examples/basic/job.json out.pdf --browser /usr/bin/chromium   # HTML
```

```js
import { readFileSync } from 'node:fs'
import { chromium } from './src/chromium.js'
import { fop } from './src/fop.js'
import { publish } from './src/publish.js'

const pdf = await publish(job, {
  fop: fop(JSON.parse(readFileSync('ci/tools.json'))),    // required for DocBook
  browser: chromium('/usr/bin/chromium'),                 // required for HTML
  root: './examples/basic',               // required; job paths cannot leave this folder
  files: {},                              // optional; other files by name, as paths or contents
  finishers: []                           // optional
})
```

## DocBook

Sheetfed checks a DocBook 5 document against the DocBook schema, turns it into XSL-FO with the DocBook XSL stylesheets, and lays it out once with FOP. It refuses the job if any tool reports a problem, or if a page number or link refers to an id that is not in the document. Then it checks the finished PDF: every page must be the size that the job asks for, every font must be embedded, all the text must be printed once and be seen, and each page must show its marking and page number, with nothing else in its margins. With `target.date`, the same job gives the same bytes. See [decision 0026](docs/decisions/0026-publish-docbook-with-apache-fop.md).

The tools are given in a JSON file. [ci/tools.json](ci/tools.json) has the paths of Debian's packages: `default-jre-headless docbook-xsl-ns docbook5-xml fop jing libsaxonhe-java`, and the fonts of the default house style, from `fonts-liberation fonts-dejavu-core fonts-dejavu-extra`.

```json
{ "java": "/usr/bin/java", "saxon": "/usr/share/java/Saxon-HE.jar", "jing": "/usr/share/java/jing.jar", "fop": "/usr/share/java/fop.jar",
  "docbookXsl": "/usr/share/xml/docbook/stylesheet/docbook-xsl-ns",
  "docbookRng": "/usr/share/xml/docbook/schema/rng/5.0/docbook.rng",
  "fonts": [{ "family": "Liberation Serif", "path": "/usr/share/fonts/truetype/liberation/LiberationSerif-Regular.ttf" },
            { "family": "Liberation Serif", "path": "/usr/share/fonts/truetype/liberation/LiberationSerif-Bold.ttf", "weight": "bold" }] }
```

`saxon`, `jing` and `fop` are jar files, which Sheetfed runs with `java`, so no shell scripts are needed. FOP's jar must be in the same folder as its libraries, as Debian's is. `jing` and `fop` can also be commands, such as Debian's `/usr/bin/jing` and `/usr/bin/fop`. A path that starts with `./` or `../` is relative to the tools file. In a program, `readToolsFile(file)` from `sheetfed/fop` reads such a file.

`fonts` lists the TrueType and OpenType files that FOP may use, by family, `weight` (`normal`, `bold` or `100` to `900`) and `style` (`normal`, `italic` or `oblique`). FOP is given these and the job's `fonts`, and no others: it does not look for fonts on the computer. The default house style uses Liberation Serif, Sans and Mono, and DejaVu Sans for symbols, each in four styles. See [decision 0030](docs/decisions/0030-every-font-is-supplied.md).

- `page` gives the size, orientation, margins and page numbers, as for HTML. The markings are printed in the top and bottom margins, and the page number as "N / M" at the bottom right.
- `page.parts` turns the pages of parts that start new pages, such as chapters and appendices, by `xml:id`: `"parts": { "appendix-b": { "orientation": "landscape" } }`. Everything inside them is turned too. To turn only a table on its page, use DocBook's `orient="land"`.
- `styles` are data in the DocBook XSL stylesheets' own terms, after Sheetfed's default house style, which uses the Liberation fonts. Sheetfed writes the XSL, so styles are not code. Names that the stylesheets do not have are refused. See [decision 0028](docs/decisions/0028-styles-as-data.md).

  ```json
  "styles": {
    "parameters": { "body.font.master": 10, "toc.section.depth": 1 },
    "attributeSets": { "section.title.level1.properties": { "font-size": "16pt", "color": "#1F3864" } },
    "roles": { "phrase": { "param": { "font-style": "italic" } } }
  }
  ```

  - `parameters` are the stylesheets' [parameters](https://docbook.sourceforge.net/release/xsl/current/doc/fo/).
  - `attributeSets` add XSL-FO properties to their attribute sets, and keep the rest.
  - `roles` give XSL-FO properties to an element whose `role` has that word, such as `<phrase role="param">`.
  - Settings that select additional resources or write files are refused, including bibliography and glossary collections, olink databases, generated graphics and `background-image`. Resource-loading colour functions are refused too. Images must be declared in the document. See [decision 0033](docs/decisions/0033-refuse-resource-loading-job-styles.md).
- For what data cannot do, the caller can add XSL stylesheets with `--stylesheet <file>`, or `stylesheets` in the library, as paths or bytes. They are imported in order, after `styles`. **An XSL stylesheet is code:** it can read and write any file that the user running Sheetfed can, so it can never be named in the job. Use only stylesheets that you trust. Neither styles nor stylesheets can change the job's page settings, markings or page numbers. Pages of another size are refused.
- Sheetfed uses the DocBook XSL stylesheets for XSLT 1.0, not their successor xslTNG, whose print output needs a commercial formatter. See [decision 0027](docs/decisions/0027-docbook-xsl-and-fop-not-xsltng.md).
- `fonts` are added to the tools' fonts, and replace one with the same family, weight and style. A family that the XSL-FO names but that neither supplies is refused, and so is a weight or style of a family that was not supplied. Generic families, such as `serif`, are printed with the Liberation fonts.
- A part of the document chooses a marking from `markings.pages` with DocBook's `security` attribute: `<chapter security="annex">`. Only the document and the parts directly inside a set, book or part, such as chapters and appendices, start new pages, so only they can have a different marking.
- Images can be PNG, JPEG, GIF or SVG files in the job folder, named by their path: `<imagedata fileref="images/logo.png"/>`. Each needs an `<alt>`, which screen readers read. An SVG image cannot refer to other files, or have scripts or text of its own. Their hashes are recorded in the metadata. Included files and other files that the document refers to are not supported yet.
- Before FOP runs, generated image and background references must name one of those supplied document images. This also applies to graphics that a caller stylesheet adds. `xml:base` in the document is refused because it can redirect resource paths; resolve those paths before publishing. The default style does not load external collections, generated icons or draft watermark images.
- `scripts`, `style`, `allowQuirksMode`, `page.border` and `page.padding` are only for HTML.

### Where each part is printed

`--layout <file>`, or `publishWithLayout(job, options)` in the library, also gives where each part of the document with an `xml:id` is printed, so that a program can find the part at a point on a page. `--intermediate <file>`, or `intermediate` in the library, gives the pages as FOP laid them out, in FOP's own [intermediate format](https://xmlgraphics.apache.org/fop/2.10/intermediate.html), so that a program can draw them without reading the PDF. See [decision 0029](docs/decisions/0029-where-each-part-is-printed.md).

To draw those pages, `--resources <folder>`, or `resources`, gives the fonts and images that they use, and `--glyphs <file>`, or `glyphs`, where each glyph of their text is printed, so that a program needs no fonts or font metrics of its own. See [decision 0030](docs/decisions/0030-every-font-is-supplied.md).

```js
const { pdf, layout, intermediate } = await publishWithLayout(job, options)
// layout.pages:     [{ page: 1, width: 595.28, height: 841.89, marking: null }]
// layout.regions:   [{ id: 'ac-2', page: 14, x: 56.7, y: 92.1, width: 481.9, height: 310.4, lines: [{ x, y, width, height }] }]
// layout.structure: { '14': 'ac-2' }, the part of each foi:struct-ref in intermediate
// intermediate:     FOP's XML bytes, unchanged
// glyphs:           [[[[0, 5560], [5560, 2770], null]]], for each page, each <text> of intermediate and each of its
//                   characters: [x, advance] in millipoints, in the text's own coordinates, or null for white space
// resources.fonts:  [{ id: 'Liberation Serif,normal,400', family, style, weight, name: 'LiberationSerif', sha256, bytes }]
// resources.images: [{ id: 'images/logo.png', mediaType: 'image/png', sha256, bytes }]
```

A font's `id` is how the intermediate format names it, by its `family`, `style` and `weight`, and `name` is its PostScript name, as the PDF names it. An image's `id` is its path in the job, as the intermediate format's `xlink:href` names it. The command line writes each file to `fonts/` or `images/` in the folder, named by its hash, and lists them in `resources.json`, with `file` instead of `bytes`.

Lengths are in points, from the top left of the page, and pages are numbered from 1. Each id has a region on each page that it is printed on, covering its lines and those of the parts inside it. Text in headers and footers, and text without an id around it, has no region. Sheetfed matches every character of FOP's laid-out pages to the finished PDF, and refuses the job if they differ. The intermediate format has no dates, so the same job gives the same bytes.

## Running and stopping

| | Command line | Library |
| --- | --- | --- |
| **Start** | Job file, output path and `--browser` | Job object, `root` and a `browser` function |
| **Result** | A PDF file, or standard output if the output is `-` | PDF bytes |
| **Errors** | Message on standard error and an exit code | `JobError`, `PolicyError` or another error |
| **Stop** | SIGINT (Ctrl+C) or SIGTERM | `signal`, an `AbortSignal` |

| Exit code | Meaning |
| --- | --- |
| 0 | Published |
| 1 | Publishing failed, for example because of the browser, a missing file, a timeout or the disk |
| 2 | Invalid command, job or finisher setup |
| 3 | A policy refused the job |
| 130, 143 | Stopped by SIGINT or SIGTERM |

For file output, the command writes a temporary file beside the target and then renames it, so a failed write leaves any existing PDF unchanged. This does not guarantee the file survives a power failure. Standard output cannot be undone, so check the exit code before using it.

The first SIGINT or SIGTERM closes Chromium and deletes its temporary profile. A second one exits immediately and can leave files behind, as can SIGKILL. Finishers receive `signal` and must stop their own work. One time limit covers the whole job, including policies and finishers. The default is 120 seconds. To change it, use `--timeout` (in seconds), or `timeout` in the library (in milliseconds). It cannot stop JavaScript that never pauses.

## Browser

The core never starts or looks for a browser. `browser` is a function that returns a new DevTools connection:

```js
async () => ({ send, on, close })
```

- `send(method, params, sessionId)` returns a promise.
- `on(method, listener)` passes event parameters to the listener.
- `close()` ends the browser, rejects unfinished calls and resolves when cleanup is done.

`src/chromium.js` is an optional launcher for a Chromium executable you supply. The CLI uses it for `--browser`. Custom connections could use a browser managed elsewhere, but only this launcher has been tested with a real browser. Use a new, isolated browser for each job, because `close()` may shut it down.

The core still serves job files, refuses other page requests and limits how long printing takes. The time limit includes connecting to the browser. The launcher adds the temporary profile, private pipe, keyring setting and dead proxy, which is a second network block. **A custom connection must provide its own isolation**, including blocking network traffic that bypasses page interception, such as frames.

## Job

```json
{
  "document": "document.html",
  "fonts": [{ "family": "Arimo", "source": "fonts/arimo.woff2", "weight": "400" }],
  "styles": ["house.css"],
  "style": { "bodyFont": "Arimo", "headingColor": "#1f2937" },
  "scripts": [],
  "page": { "size": "A4", "orientation": "portrait", "margins": "20mm", "numbers": true },
  "markings": { "classification": "OFFICIAL", "handling": "Example handling text" },
  "target": { "type": "pdf", "date": "2026-12-01T00:00:00Z", "attachments": [] }
}
```

Only `document` and `target.type` are required. Unknown fields are errors, so a misspelt `markings` cannot produce an unmarked document.

The [supported-input contract](docs/supported-inputs.md) defines both publishing routes and their validation limits. Packaged JSON Schemas are available as `sheetfed/job.schema.json` for the core API and `sheetfed/default-job.schema.json` for the default markings. Associate them in your editor or validator; `$schema` is not a job field. Schema success is an authoring check; publishing still validates resources, document semantics and engine output. From a checkout, `node examples/check-job.mjs examples/basic/job.json` runs the default profile after `npm ci --ignore-scripts`.

| Field | What it does |
| --- | --- |
| `allowQuirksMode` | Set to `true` to publish a document that would be laid out in quirks mode. See [Missing characters and unsupported features](#missing-characters-and-unsupported-features). |
| `metadata` | How much to record in the PDF's metadata: `"full"` (the default) or `"minimal"`. See [Metadata](#metadata). |
| `fonts` | Loads each font file before layout. Publishing stops if one fails. |
| `styles` | Adds stylesheets, in order, after the document's own. |
| `style` | Sets CSS variables. `bodyFont` becomes `--body-font`, and your CSS decides how to use it. |
| `scripts` | Runs scripts, in order. If one sets `window.publishReady` to a promise, printing waits for it. |
| `page` | Sets CSS `@page` values: `size`, `orientation`, `margins`, `border` and `padding`. `numbers` adds "1 / 4". |
| `markings` | The text of the markings: `classification`, `handling` and `pages` by default. Styles are supplied separately. |
| `target.date` | Replaces the PDF dates that Chromium or FOP writes, so that output can be reproduced. Whole seconds in UTC, such as `2026-12-01T00:00:00Z`. If omitted, the current time is used. |
| `target.attachments` | Files to embed: `name`, `source`, and optional `mediaType` and `description`. Needs a finisher. |

Files must be in the job folder or supplied by name. For example, `--file house.css=/srv/shared/house.css` supplies the file that the job calls `house.css`. In the library, use `files`. Supply every file that a shared stylesheet loads, too. Supplied files are used before files with the same name in the job folder. Symbolic links in the job folder cannot point outside it. Missing files and blocked page requests stop publishing. Sheetfed never needs a network connection. The tests check that fetches, frames, workers, WebSockets and WebRTC cannot reach a local server. This is **not a sandbox for untrusted documents or scripts**, and other network routes could exist, so also block network access outside the browser in production. Chromium's own sandbox stays on.

## Policies and markings

A policy is an optional function that can refuse a job before the browser starts. It throws an error or returns `false` to refuse the job. It receives a copy of the job, so it cannot change it. Any error refuses the job.

```js
export default (job) => { if (!job.markings) throw new Error('A marking is required.') }
```

Use `--policy module.js` to add one to the command, and repeat it to add more. In the library, pass `policies`. This replaces the default policy, so include `environmentPolicy()` in the list to keep it.

The included **environment policy** gives administrators an optional way to limit markings to those that suit the environment. It helps prevent mistakes but is not a security boundary, because anyone who controls the environment or calling code can change it. The command always includes it, but it does nothing until it is turned on:

```sh
export STRICT_MARKINGS=1
export CLASSIFICATION="OFFICIAL"
export DLM="Example handling text"
```

You can also turn it on with `--strict`, or with `environmentPolicy({ strict: true })` in the library. Neither a job nor `strict: false` can turn off `STRICT_MARKINGS`.

- A classification is required and must exactly match a value in `CLASSIFICATION`.
- A handling marking (DLM) is optional. If present, it must exactly match a value in `DLM`.
- Separate values with `|`. An unset variable allows nothing, and there is no ranking.

Policies check the job. They do not check text in the document or changes made by finishers.

### Markings

By default, `classification` and `handling` are printed at the top and bottom of every page. For different markings on different pages, give each section a CSS page name:

```json
"markings": {
  "classification": "OFFICIAL",
  "pages": { "annex": { "classification": "SECRET", "handling": "Example" } }
}
```

```html
<style>.annex { page: annex }</style>
<body>
  <main>Usual content</main>
  <section class="annex">Annex content</section>
</body>
```

Each differently marked section starts on a new page. **Put each section directly inside `<body>` as a normal block.** Sheetfed refuses layouts that could put content on a page with the wrong marking, and markings for page names that are not used. Pages without their own marking use the usual one. Sheetfed does not know which marking content needs, so the author must choose the right page name.

Markings use the `@top-center` and `@bottom-center` page margin boxes, so documents with markings cannot use those boxes. Other page headers and footers can be printed beside them if they fit. Sheetfed refuses the job if its margins are too small, or if it uses a style known to hide or change markings.

To change the style, use `--markings style.js`. To use a supplied font, set `font-family` to its name:

```js
export default { style: { color: '#c00000', 'font-family': 'Arimo', 'font-size': '10pt' }, maxLength: 60 }
```

In the library, use `markings: createMarkings({ style, maxLength })`. The default styles do not claim to meet any marking standard. To replace the module, supply a function that receives `job.markings` and returns page margin boxes, or `null` if the job has no markings. The name `''` is required, and is used for every page without its own marking:

```js
export default ({ level }) => ({ '': { 'top-left': { content: JSON.stringify(level), color: 'red' } } })
```

## Content check

Before printing, Sheetfed looks for content that could be lost, covered or hard to read. **If it finds any, it lists the problems and does not create a PDF.** For example:

```text
Some content could be lost or hard to read:
  <td> "Long value" is too wide for the page, or is off its edge
```

It finds problems such as wide tables, long words, boxes that hide text, covered, overlapping or invisible text, fixed headers, closed `details`, and page headers or footers that do not fit. The document's scripts are stopped before the check, so they cannot change it before printing. It also refuses content that is too wide even when Chromium could shrink the whole document to fit.

To fix wide content, let it wrap (for example, with `overflow-wrap: anywhere` or `white-space: pre-wrap`), use fewer columns, or put it on a landscape page. If hiding something is intentional, add `data-sheetfed-allow-hidden` to that element. This skips the check for everything inside it, so use it carefully. It does not turn off the checks that keep content on pages with the right marking.

After printing, Sheetfed reads the text back out of the finished PDF and compares it with the text that should be printed. It also finds where each glyph is on its page. Chromium can lose text or cut it in half where pages break without any error, so **if any text is missing, printed more than once, cut off, printed over other text or cannot be checked, Sheetfed refuses the job**:

```text
Some text in the finished PDF is missing, repeated, cut off, printed over other text or cannot be checked:
  <p> "Backups are tested every month." is missing. It should be on or after page 12
Chromium can lose or repeat text where pages break, without an error. Different page margins, or removing orphans, widows or break rules near the text, can avoid it.
```

Chromium cuts content that it cannot split between pages, such as an `inline-block` taller than a page, and moves content with a negative margin or offset onto the page before a forced break. Let such content split, or remove the offset.

Spaces, dashes and case are not compared. Text added by CSS, form values and text in images are not checked. Text with a CSS `filter` or `-webkit-box-reflect` is refused, because Chromium prints it as an image. Shadows, strokes and emphasis marks are allowed on text that has them. Text covered by boxes or images is only found before printing. `data-sheetfed-allow-hidden` also lets text be missing, cut off or printed over other text in the PDF.

These are guard rails, **not a guarantee**. See decisions [0019](docs/decisions/0019-content-check.md), [0024](docs/decisions/0024-check-the-finished-pdf.md) and [0025](docs/decisions/0025-check-that-printed-text-can-be-seen.md) for their limits.

## Contents page numbers

Add `data-sheetfed-page` to a link. Its text becomes the page number of the section it links to:

```html
<p><a href="#intro">Introduction</a> <a href="#intro" data-sheetfed-page></a></p>
<h1 id="intro">Introduction</h1>
```

The target must be a block with text or an image, such as a heading. The number is the page's position in the PDF, so these links cannot be used with CSS that changes the page counter.

## Footnotes

Put the note where its number should appear. It can include formatting and links:

```html
<p>Some text.<span data-sheetfed-footnote>See <em>the guide</em>.</span></p>
```

Sheetfed numbers the notes and prints each one at the bottom of the same page as its number. To style them, use `.sheetfed-notes` (the group), `.sheetfed-note` (each note) and `.sheetfed-note-ref` (the numbers).

Every page leaves enough space for the largest group of notes. A note cannot continue on the next page. With the notes hidden, Sheetfed checks their space in the PDF and refuses the job if it contains any text or images. For example, contain floats in a block with `display: flow-root`, and make sure tall pictures fit above the notes. `<body>` cannot have top padding, or a top or bottom border.

Page numbers and footnotes can change where content is printed, so Sheetfed prints until nothing moves, then checks the final PDF. This makes these jobs slower. See [decision 0020](docs/decisions/0020-page-numbers-and-footnotes.md) for all the limits.

## Missing characters and unsupported features

If no font has a character, Sheetfed refuses the job and explains why:

```text
Some characters are not in any available font, so they would not be readable (page 1):
  U+13000 "𓀀" in <p> "Symbol 𓀀 here" (font-family: serif)
```

To fix this, supply a font that has the character.

Text files must be decoded correctly before any font is used. HTML files can declare their encoding with a byte order mark, `<meta charset>` or an XML declaration, such as `ISO-8859-1` output from XSLT. Stylesheets and scripts can use a byte order mark. Anything else must be UTF-8. Sheetfed refuses a file that is not valid in its encoding, or that declares an encoding browsers do not support, rather than replacing characters:

```text
Could not load:
  https://document.invalid/document.html (is not valid UTF-8 and does not declare another encoding. Save it as UTF-8.)
```

Sheetfed cannot tell when a file declares the wrong encoding but is still valid in it, for example UTF-8 text declared as `windows-1252`, which prints `CafÃ©`.

A document without a doctype, or with an old one such as HTML 3.2, is laid out in **quirks mode**. This copies the mistakes of old browsers: tables do not use the page's font size, some spacing changes, and some invalid CSS is accepted. Sheetfed refuses it, because the layout is usually not what was intended. For XSLT, use `method="html" version="5"`, or add a doctype to XML output. To publish it anyway, set `"allowQuirksMode": true`. Limited quirks mode, used by HTML 4.01 and XHTML 1.0 Transitional doctypes, is allowed, because it only changes line heights around images in table cells. See [decision 0022](docs/decisions/0022-text-encodings-and-quirks-mode.md).

Sheetfed also refuses print features that Chromium does not support, such as `target-counter()`, `string-set` and `float: footnote`, and suggests what to use instead. It does not remove them, because that could lose content. See [decision 0021](docs/decisions/0021-missing-characters-and-unsupported-features.md).

## Page layout

Use Chromium's CSS `@page` support for margins, headers, footers and page numbers. It has supported content in page margins, such as `@bottom-right`, since [version 131](https://developer.chrome.com/blog/print-margins). Do not use `position: fixed` for page headers, because it can cover content.

Choose the page size in the job, using a standard CSS name such as `A4` or `Letter`, or dimensions such as `210mm 297mm`. Job page settings replace the document's general `@page` settings. They do not replace its settings for `:first`, `:left`, `:right` or named pages, so landscape sections still work. `page.numbers` cannot be used if the document already uses `@bottom-right`.

**In Chromium, page rules in a later stylesheet win, even if they are less specific.** Put rules such as `@page :first` in the same stylesheet as your general `@page` rule, or in a later one. Page rules in `@layer` are refused. See [decision 0005](docs/decisions/0005-pagination.md).

Scripts can change the layout before printing. They cannot remove the real page margins if the job has markings.

## Finishers

Finishers are supplied tools that change the PDF after Chromium or FOP prints it. Chromium cannot add attachments, so those need one. Finishers run in order on the printed PDF:

```js
{ name: 'example', handles: ['attachments'], async run(pdf, job, read, signal) { return pdf } }
```

A job with attachments is refused unless a finisher says it handles `attachments`. The publisher checks only that each finisher returns something that looks like a PDF. The finisher must check its own result.

Sheetfed's own content, page and layout checks apply **before finishers run**. A converter can change those properties, including the accessibility tags, markings and page positions. Where the delivered artifact needs checks, put a validating finisher last, after every converter and attachment step. Adding another transformation after that check means its result no longer describes the delivered bytes. See [decision 0034](docs/decisions/0034-validate-with-a-final-finisher.md).

Finishers and policies are code, so a job file cannot name them. Pass them to the library, or use `--finish module.js` with the finisher as the module's default export. Repeat the option to add more.

- `examples/finishers/attachments.js` exports a function that takes `PDFDocument` from pdf-lib.
- `examples/finishers/command.js` exports `external`, which wraps a command-line PDF converter, and `validation`, which wraps a final check. Both take a `name` and a `command` function returning `[executable, ...arguments]`. For conversion, the function receives `(input, output, job)`; for validation, `(input, job)`.

The validation command must leave its input unchanged and exit non-zero if any requested check fails. The helper refuses failures or changed input, cleans up its temporary files, and returns the original PDF bytes on success. A validator that reports problems only in its output needs an adapter that gives a failure exit code. The caller chooses which properties and, for PDF/A, which profile the final tool must check.

PDF/A is outside Sheetfed's scope. Callers who need it can supply a finisher, and are responsible for checking the result. See [decision 0008](docs/decisions/0008-finishers-and-pdfa.md).

## Metadata

Sheetfed records how each PDF was made in its document information, which PDF viewers show as document properties:

```text
Producer: Sheetfed 2026.12.5-rc.1; HeadlessChrome/156.0.8078.79
Sheetfed: {"sheetfed":"2026.12.5-rc.1","browser":"HeadlessChrome/156.0.8078.79 @a21ce95c…",
           "document":"document.html sha256:5e1c…","styles":["house.css sha256:9b07…"],
           "page":{"size":"A4","margins":"20mm"},"markings":{"classification":"OFFICIAL"}}
```

- `browser` is Chromium's version and the source revision it was built from.
- Each job file is recorded with the SHA-256 hash of the bytes that were used, so a reader can check that they have the same document, stylesheets and scripts. Files that these load, fonts and `style` values are not recorded.
- Names are those the job uses, never paths on this machine.
- `page`, `markings` and `allowQuirksMode` are copied from the job. The marking text is recorded because records and data-loss-prevention systems can read it there. It stays in the metadata even if the pages' markings are later removed.

For DocBook, `tools` gives the versions of FOP, Saxon, DocBook XSL and Java instead of `browser`. Images and fonts are recorded with their hashes, `styles` as they are, and the caller's XSL stylesheets as `stylesheets`, by name and hash.

Set `"metadata": "minimal"` to record only the versions and the files' hashes, without names or settings. The entries are added to the end of Chromium's PDF as a standard PDF update, so Chromium's bytes are unchanged. They do not change whether a repeat run gives identical bytes. Finishers run afterwards and can change the metadata. See [decision 0023](docs/decisions/0023-metadata.md).

## Reproducibility

With `target.date` set, repeat runs on the same machine gave identical bytes. Different Chromium versions or fonts can change the output. Finishers can too, and must handle their own dates and IDs.

Markings use a font installed on the host unless their style names a supplied font. Text can also fall back to an installed font if the supplied fonts lack a character. To reduce differences between machines, use the same operating system, Chromium build, installed fonts, CPU architecture and settings. Matching output between machines has not been tested.

**No Chromium guarantee of identical output was found**, either between platforms or between versions (checked 2026-12-01):

- Chromium's [test guide](https://chromium.googlesource.com/chromium/src/+/HEAD/docs/testing/writing_web_tests.md) says rendering depends on things such as the graphics card, text system and operating system settings. Its pixel tests often need different reference images for each platform.
- The `printToPDF` [protocol definition](https://github.com/ChromeDevTools/devtools-protocol/blob/master/json/browser_protocol.json) says nothing about reproducible output. It marks tagged PDFs and document outlines, which this project uses, as experimental.
- [Skia](https://github.com/google/skia/blob/main/include/docs/SkPDFDocument.h), Chromium's PDF library, says its threaded and PDF/A modes are not reproducible. The PDF setup code in [Chromium 156.0.8078.79](https://chromium.googlesource.com/chromium/src/+/refs/tags/156.0.8078.79/printing/common/metafile_utils.cc) does not turn on either mode. It does add the current time, which `target.date` replaces. This helps explain the repeatable results but does not guarantee them.

Treat byte-identical output as something to test for a fixed setup. Compare the results again whenever that setup changes.

## Test

The tests need the locked development dependencies (`npm ci --ignore-scripts`), Poppler (`pdftotext`, `pdftoppm`, `pdfinfo` and `pdffonts`) on the `PATH`, a browser in `BROWSER`, and the DocBook tools and their fonts in a tools file, `FOP_TOOLS`. Ajv and ajv-formats test the authoring schemas; they are not runtime dependencies. Tool paths come from those settings, so the tests can run on other platforms with other tools.

```sh
BROWSER=/usr/bin/chromium FOP_TOOLS=ci/tools.json npm test
```

Run the tests on each browser you support, because these are different programs:

- `chromium --headless` is the full browser without a visible window ("new" headless mode).
- `chromium-headless-shell`, or `chrome-headless-shell` from Google, is the smaller "old" headless mode. It has been [separate from Chrome since version 132](https://developer.chrome.com/blog/removing-headless-old-from-chrome).

**Before each commit:** GitHub only runs the tests for pull requests to `main` and for release tags, so test locally. A pre-commit hook in `.githooks` runs every test on each browser, using exactly the files being committed, and stops the commit if any fail. It takes about 2.5 minutes on both browsers. Turn it on once in each clone:

```sh
git config core.hooksPath .githooks
git config sheetfed.browsers "/usr/bin/chromium /path/to/chromium-headless-shell"
git config sheetfed.tools ci/tools.json
```

It is skipped for commits that only change documentation, and on `wip/*` branches. To skip it once, use `git commit --no-verify`.

The tests cover the command, library, content check, page layout and DocBook publishing. The layout tests read the finished PDFs and look for missing, repeated, hidden or overlapping text. They also include deliberate mistakes to check that these problems can be found. pdf-lib and Ghostscript are not in the automated tests and were only checked by hand.

## Develop, build and release

**Develop:** run directly from source; there is no build step. Run `npm test` with each supported browser. `make help` lists shortcuts for testing, packaging and releasing.

**Package:** `npm run pack` makes the npm package, `dist/sheetfed-<version>.tgz`, of `src/`, `schema/`, `LICENSE`, `README.md` and `package.json`, plus the changelog when present. It is about 0.1 MB. To test it as a user would install it:

```sh
npm install --prefix /tmp/sheetfed-installed --offline dist/sheetfed-*.tgz
SHEETFED=/tmp/sheetfed-installed/node_modules/.bin/sheetfed BROWSER=/usr/bin/chromium-headless-shell FOP_TOOLS=ci/tools.json node --test test/cli.test.js
```

- Sheetfed was built as a 117 MB Node binary before. That binary is not built for now; see [decision 0031](docs/decisions/0031-release-an-npm-package.md).
- `--finish` loads JavaScript modules and their installed dependencies with `require()`, so modules cannot use top-level `await`.
- Node's `NODE_OPTIONS` can load code into Sheetfed. Run it in an environment that you control.

**Check:** GitHub tests the source and the installed package on both browsers. Docker is used only in development, to give these tests a known Debian system. Sheetfed [does not support running in containers](docs/decisions/0015-no-container-support.md). To run the same checks locally:

```sh
docker build -f ci/Dockerfile -t sheetfed-ci .
docker run --rm --init --network=none --shm-size=1g --cap-drop=ALL \
  --security-opt=no-new-privileges --security-opt=seccomp=unconfined \
  --security-opt=apparmor=unconfined sheetfed-ci
```

The two `unconfined` options let Chromium start its own sandbox. They are for testing only; see [decision 0012](docs/decisions/0012-build-release-and-update.md).

**Release:** see [packaging and releasing](docs/releasing.md) for how to install a release, check a download, make a package from source or make a release.

**Run in production:** use one process and one browser per job, as an unprivileged user, with CPU, memory and overall time limits. Use a private temporary folder that is cleared if a process is killed. Retry code 1 only when the cause may be temporary; codes 2 and 3 need a change first.

**Update:** Chromium's stable channel gets [a major version every two weeks and security updates weekly](https://chromium.googlesource.com/chromium/src/+/HEAD/docs/process/release_cycle.md). Update the browser separately from the publisher, then run the tests and compare sample PDFs. Fixing a version should make updates deliberate, not delay security fixes. To roll back, return to the last tested set of versions, unless that would bring back a security problem.

## Why `--password-store=basic`

Headless Chromium can still use the Linux keyring, where it normally keeps the key that encrypts saved data such as cookies. Page loads stalled when publishing over SSH with no display. GNOME Keyring was available over D-Bus, but its `login` keyring was locked, and there was no display for an unlock prompt. Cutting off D-Bus fixed the stall, and so did this flag. Chromium has [a report of a similar hang](https://issues.chromium.org/issues/343125281).

The flag stops Chromium using the keyring and protects its saved data less strongly. The launcher uses a new temporary profile for each job and deletes it when the browser closes. If the publisher itself is killed, that folder can be left behind. Do not use this flag with a normal browser profile.

## Licence

Sheetfed uses the [MIT licence](LICENSE), which is in the package.

Chromium, fonts, finishers and other supplied tools are not included and have their own licences.

## Name

Sheetfed is named after a sheet-fed printing press, which prints only the sheets it is given. No trademark check has been done yet. See [decision 0013](docs/decisions/0013-name.md).

Chromium™ is a [Google trademark](https://about.google/brand-resource-center/trademark-list/). This project is not affiliated with or endorsed by Google.
