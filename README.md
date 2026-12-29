# Sheetfed

Sheetfed publishes DocBook 5 and HTML documents to PDF, from the command line or a JavaScript library. It uses Apache™ FOP for DocBook and headless Chromium™ for HTML. It checks the rendered PDF and refuses jobs when its checks find missing text or layout problems.

A job describes the document, styles, fonts, page settings and markings. Callers publishing DocBook can also ask where each part of the document is printed, and for the fonts, images and glyph positions needed to draw the pages. Callers can add their own policies, which can refuse a job, and finishers, which change the PDF afterwards.

Sheetfed only publishes. Convert application data to DocBook or HTML before calling it. Writing, approving, storing and managing documents belong to the calling application. See the [mission](docs/mission.md).

**Status:** working prototype. This revision is being prepared as release candidate `2026.12.29-rc.1`, with optional, independently validated PDF/A for DocBook. The job format may change; see the [release checklist](docs/release-checklist.md) for validation requirements and the [design decisions](docs/decisions/README.md). This release targets Linux and Windows; macOS is outside its scope.

## Install

Each [GitHub release](https://github.com/dmblack/sheetfed/releases) has three packages, with checksums, inventories and signed build provenance:

| Package | Includes | You supply |
| --- | --- | --- |
| npm archive | JavaScript library, command line and job schemas | Node 26 or later; the DocBook tools and fonts, or Chromium |
| Linux x64 distribution | Command line, Node, Java, FOP, the DocBook tools, fonts and job schemas | Linux with the GNU C Library and the system libraries its inventory lists; Chromium for HTML |
| Windows x64 distribution | Command line, Node, Java, FOP, the DocBook tools, fonts and job schemas | Windows 10, or Windows Server 2016, or later; Chromium for HTML |

**A distribution** includes the DocBook publishing tools and fonts. It needs the operating-system prerequisites listed above. Unpack it and run its launcher, which selects the bundled tools:

```sh
# Linux: publish a DocBook job with the unpacked distribution's tools.
./sheetfed-2026.12.22-rc.1-linux-x64/bin/sheetfed job.json out.pdf
```

```powershell
# Windows PowerShell: publish a DocBook job with the bundled tools.
.\sheetfed-2026.12.22-rc.1-win-x64\bin\sheetfed.cmd job.json out.pdf
```

The distributions do not include the examples. To try one, download [examples/docbook](examples/docbook) from this repository. Installing on a clean computer, and on Windows using folders whose names contain spaces, have not been tested yet.

**The npm package** is attached to the release, not published on the npm registry. Its URL works once the release candidate is published:

```sh
# Install the library and CLI once this RC has been published.
npm install https://github.com/dmblack/sheetfed/releases/download/2026.12.22-rc.1/sheetfed-2026.12.22-rc.1.tgz
```

Then use `npx sheetfed` for the command line, and `import { publish } from 'sheetfed'` for the library. The tool adapters are `sheetfed/fop` and `sheetfed/chromium`, and the default markings are `sheetfed/markings`.

**Ubuntu 24.04.** Its `nodejs` package is version 18, older than the Node 26 the npm package needs. Node 26 from nodejs.org also needs `libatomic1`, which a base system lacks. With the DocBook packages listed under [Tools and fonts](#tools-and-fonts) and the FOP setting given there, an npm package built from commit d23cd49 published DocBook on a clean `ubuntu:24.04` system on 29 December 2026. Its PDF had the same text, and the same pages at 60 dpi, as the PDF made from the same DocBook and job on Debian 13 with FOP 2.10.

See [packaging and releasing](docs/releasing.md) for what each package contains and how to check a download.

## Quick start

These commands run from a checkout of this repository, with Node 26 or later. The DocBook example needs the DocBook tools and fonts listed in a tools file; [ci/tools.json](ci/tools.json) lists Debian's packages. The HTML example needs a Chromium executable.

```sh
# Publish the included DocBook and HTML jobs using caller-supplied tools.
node src/cli.js examples/docbook/job.json out.pdf --tools ci/tools.json    # DocBook
node src/cli.js examples/basic/job.json out.pdf --browser /usr/bin/chromium  # HTML
```

These are the DocBook example's contents page and chapter page. [Everything Sheetfed made from it](examples/docbook/output) is in the repository: the PDF, and the layout, intermediate format, glyphs and fonts described in [Where each part is printed](#where-each-part-is-printed).

<p><img src="examples/docbook/output/page-3.png" alt="Page 3: the table of contents, with page numbers" width="300"> <img src="examples/docbook/output/page-5.png" alt="Page 5: chapter 1, with a list, a table and a footnote, and the page number at the bottom right" width="300"></p>

A document whose name ends in `.xml` or `.dbk`, in any case, is DocBook, and needs `--tools` or a tools file in `SHEETFED_TOOLS`. Any other document is HTML, and needs `--browser`.

The same jobs through the library:

```js
/** Publishes the included DocBook and HTML jobs and writes each PDF to its own file. */
import { readFileSync, writeFileSync } from 'node:fs'
import { readToolsFile } from './src/fop.js'
import { chromium } from './src/chromium.js'
import { publish } from './src/publish.js'

/**
 * Reads a job from its example folder without changing its settings.
 * @param {string} folder Folder containing job.json and its document resources.
 * @returns {object} Parsed Sheetfed job.
 */
const job = (folder) => JSON.parse(readFileSync(`${folder}/job.json`, 'utf8'))

// DocBook: FOP tools from a tools file.
writeFileSync('docbook.pdf', await publish(job('examples/docbook'), {
  fop: await readToolsFile('ci/tools.json'),
  root: 'examples/docbook'
}))

// HTML: a Chromium executable.
writeFileSync('html.pdf', await publish(job('examples/basic'), {
  browser: chromium('/usr/bin/chromium'),
  root: 'examples/basic'
}))
```

`root` is required: it is the folder that holds the job's files, and job paths cannot leave it. Other options are `files`, which supplies files from elsewhere by name, and `policies`, `markings`, `stylesheets`, `finishers`, `timeout` and `signal`, described below.

## Job

This is [examples/docbook/job.json](examples/docbook/job.json):

```json
{
  "document": "document.xml",
  "styles": {
    "parameters": { "body.font.master": 11 },
    "attributeSets": { "section.title.level1.properties": { "color": "#1F3864" } }
  },
  "page": { "size": "A4", "margins": "20mm", "numbers": true },
  "target": { "type": "pdf", "date": "2026-12-01T00:00:00Z" }
}
```

Only `document` and `target.type` are required. Unknown fields are errors, so a misspelt `markings` cannot produce an unmarked document.

| Field | What it does |
| --- | --- |
| `document` | The document. Its name chooses [DocBook](#docbook) or [HTML](#html). |
| `styles` | DocBook: `parameters`, `attributeSets` and `roles`, as data. HTML: CSS files, applied in order after the document's own styles. |
| `fonts` | Font files to use: `family`, `source`, and optional `weight` and `style`. Publishing stops if one cannot be used. |
| `page` | Size, orientation, margins and page numbers. DocBook can also turn parts of the document; HTML can also set `border` and `padding`. |
| `markings` | Optional text printed at the top and bottom of each page: `classification`, `handling` and `pages` by default. See [Markings](#markings). |
| `watermark` | Optional DocBook preset printed diagonally behind the text on every page. See [Pages, markings and images](#pages-markings-and-images). |
| `metadata` | How much to record in the PDF's metadata: `"full"` (the default) or `"minimal"`. See [Metadata](#metadata). |
| `target.date` | Replaces the dates that FOP or Chromium writes in the PDF, so that output can be reproduced. Whole seconds in UTC, such as `2026-12-01T00:00:00Z`. Without it, the current time is used. |
| `target.conformance` | Optional DocBook PDF/A profile: `"PDF/A-1b"`, `"PDF/A-2b"` or `"PDF/A-3b"`. Requires veraPDF; see [PDF/A](#pdfa). |
| `target.attachments` | Files to embed: `name`, `source`, and optional `mediaType` and `description`. Needs a [finisher](#finishers). |
| `style`, `scripts`, `allowQuirksMode` | HTML only. See [HTML](#html). |

**Schemas.** `sheetfed/job.schema.json` describes the job for any marking function, and `sheetfed/default-job.schema.json` adds the default markings. Associate them in your editor or validator; `$schema` is not a job field. A job that matches the schema can still be refused, because publishing also checks the files, the document and the PDF. From a checkout, run `npm ci --ignore-scripts`, then `node examples/check-job.mjs examples/docbook/job.json`. The [supported-input contract](docs/supported-inputs.md) gives everything that both routes accept, and the limits of their checks.

**Files** must be in the job folder or supplied by name. For example, `--file house.css=/srv/shared/house.css` supplies the file that the job calls `house.css`; in the library, use `files`. Supplied files are used before files with the same name in the job folder. Symbolic links in the job folder cannot point outside it. Missing files stop publishing.

## DocBook

DocBook is the main route. Sheetfed checks the document against the DocBook schema, turns it into XSL-FO with the DocBook XSL stylesheets, and lays it out once with FOP. Tool errors, broken references and unsupported resources stop publishing.

Sheetfed then checks the finished PDF: the size of every page, that every font is embedded, that all the expected text is printed and can be seen, and the markings and page numbers. The text comparison starts from the XSL-FO, so it cannot find source content that a stylesheet left out. It ignores case, spaces and dashes, so it does not prove that every character is exact or that the pages look right. These checks are made before any finishers run. See [decision 0026](docs/decisions/0026-publish-docbook-with-apache-fop.md) and [what a successful publish establishes](docs/supported-inputs.md#what-a-successful-publish-establishes).

### Tools and fonts

The tools are given in a JSON file. [ci/tools.json](ci/tools.json) has the paths of Debian's packages, `default-jre-headless docbook-xsl-ns docbook5-xml fop jing libsaxonhe-java`, and the fonts of the default house style, from `fonts-liberation fonts-dejavu-core fonts-dejavu-extra`. A distribution has its own, in `tools/tools.json`.

```json
{ "java": "/usr/bin/java", "saxon": "/usr/share/java/Saxon-HE.jar", "jing": "/usr/share/java/jing.jar", "fop": "/usr/share/java/fop.jar",
  "docbookXsl": "/usr/share/xml/docbook/stylesheet/docbook-xsl-ns",
  "docbookRng": "/usr/share/xml/docbook/schema/rng/5.0/docbook.rng",
  "fonts": [{ "family": "Liberation Serif", "path": "/usr/share/fonts/truetype/liberation/LiberationSerif-Regular.ttf" },
            { "family": "Liberation Serif", "path": "/usr/share/fonts/truetype/liberation/LiberationSerif-Bold.ttf", "weight": "bold" }] }
```

- `saxon`, `jing` and `fop` are jar files, which Sheetfed runs with `java`, so no shell scripts are needed. FOP's jar must be in the same folder as its libraries, as Debian's is. `jing` and `fop` can also be commands, such as Debian's `/usr/bin/jing` and `/usr/bin/fop`.
- On Ubuntu 24.04, FOP 2.8's `/usr/share/java/fop.jar` does not start as a jar: FOP stops with its own message, `fop.jar not found in directory`. Use `"fop": "/usr/bin/fop"` there. As a command, FOP cannot take the heap settings below.
- A path that starts with `./` or `../` is relative to the tools file. In a program, `readToolsFile(file)` from `sheetfed/fop` reads such a file.
- `javaInitialHeapMb` and `javaMaxHeapMb` optionally set each JVM's initial and maximum heap, in MiB (1,048,576 bytes), using `-Xms` and `-Xmx` directly on the command line. Values must be non-negative safe integers; `0` or omission leaves the corresponding option unset. When both are nonzero, the initial heap must not exceed the maximum. Nonzero heap settings require jar paths for both `jing` and `fop`, because executable wrappers manage their own JVM arguments.
- `fonts` lists the TrueType and OpenType files that FOP may use, by family, `weight` (`normal`, `bold` or `100` to `900`) and `style` (`normal`, `italic` or `oblique`). FOP is given these and the job's `fonts`, and no others: it never looks for fonts on the computer. A job's font replaces a tools font with the same family, weight and style.
- A family that the XSL-FO names but that no font supplies is refused, and so is a weight or style of a family that was not supplied. The default house style uses Liberation Serif, Sans and Mono, and DejaVu Sans for symbols, each in four styles. Generic families, such as `serif`, are printed with the Liberation fonts. See [decision 0030](docs/decisions/0030-every-font-is-supplied.md).

For example, add `"javaInitialHeapMb": 256` and `"javaMaxHeapMb": 2048` to a tools file to request a 256 MiB initial heap and a 2 GiB maximum. CLI callers use that file with `--tools`. Library callers can supply the same settings to `fop()`, or override a tools file with `readToolsFile(file, { javaInitialHeapMb: 256, javaMaxHeapMb: 2048 })`; an override of `0` clears a file's value. Sheetfed supplies no heap environment-variable defaults or free-form JVM arguments. The settings apply to Saxon, Jing, FOP, their version probes and veraPDF, and are not job fields or PDF metadata. They do not change publication output identity; callers should keep them out of publication cache keys.

Each heap limit applies to one JVM, and does not cap its native memory, Sheetfed's Node process or concurrent jobs. Java still inherits the caller's environment, including standard JVM option variables; control that environment when predictable sizing is required. Size the processes together for the available host memory. Java-reported memory exhaustion fails publishing with `error.code === 'ERR_JAVA_OUT_OF_MEMORY'` in the library, or exit code `1` in the CLI. Its message preserves the memory cause even when a long stack trace pushes it outside the normal last 20 lines; the library error's `output` retains the full tool output, with `exitCode` and `signal` when available. A process killed without a Java memory diagnostic is not automatically classified as out of memory.

Sheetfed prints DocBook through XSL-FO, which is made for paged publications, with the DocBook XSL stylesheets for XSLT 1.0 and FOP. It does not print through HTML and CSS. For that reason it does not use xslTNG, the successor to those stylesheets, which prints through HTML and a CSS formatter. See [decision 0038](docs/decisions/0038-print-through-xsl-fo.md).

### Styles

`styles` are data in the DocBook XSL stylesheets' own terms, applied after Sheetfed's default house style. Sheetfed writes the XSL, so styles are not code. Names that the stylesheets do not have are refused. See [decision 0028](docs/decisions/0028-styles-as-data.md).

```json
"styles": {
  "parameters": { "body.font.master": 10, "toc.section.depth": 1 },
  "attributeSets": { "section.title.level1.properties": { "font-size": "16pt", "color": "#1F3864" } },
  "roles": { "phrase": { "param": { "font-style": "italic" } } }
}
```

- `parameters` are the stylesheets' [parameters](https://docbook.sourceforge.net/release/xsl/current/doc/fo/).
- `attributeSets` add XSL-FO properties to the stylesheets' attribute sets, and keep the rest.
- `roles` give XSL-FO properties to an element whose `role` has that word, such as `<phrase role="param">`.
- Settings that load other files or write files are refused. These include bibliography and glossary collections, olink databases, generated graphics, `background-image` and colour functions that load colour profiles. See [decision 0033](docs/decisions/0033-refuse-resource-loading-job-styles.md).

For what data cannot do, the caller can add XSL stylesheets with `--stylesheet <file>`, or `stylesheets` in the library, as paths or bytes. They are imported in order, after `styles`. **An XSL stylesheet is code:** it can read and write any file that the user running Sheetfed can, so a job can never name one. Use only stylesheets that you trust. Neither styles nor stylesheets can change the job's page settings, markings or page numbers; pages of another size are refused.

### Pages, markings and images

- `page` gives the size, orientation, margins and page numbers. The markings are printed in the top and bottom margins, and the page number as "N / M" at the bottom right.
- `page.parts` turns the pages of parts that start new pages, such as chapters and appendices, by `xml:id`: `"parts": { "appendix-b": { "orientation": "landscape" } }`. Everything inside them is turned too. To turn only a table on its page, use DocBook's `orient="land"`.
- A part of the document chooses a marking from `markings.pages` with DocBook's `security` attribute, such as `<appendix security="annex">`. Only the document and the parts directly inside a set, book or part, such as chapters and appendices, start new pages, so only they can have a different marking.
- Set `"watermark": "SAMPLE"` in the job to print a diagonal watermark behind the text on every page. The presets are `DRAFT`, `SAMPLE`, `COPY`, `CONFIDENTIAL`, `DO NOT COPY` and `DO NOT DISTRIBUTE`. A job preset takes precedence over `draft.mode`.
- For status-driven **DRAFT** pages, omit the job's `watermark`, set `styles.parameters["draft.mode"]` to `"maybe"` and mark a book, article or component that starts pages with `status="draft"`. Components inherit that status and can set `status="final"` for their own pages. Use `"yes"` to watermark the entire document or `"no"` for a final build. The default is `"no"`.
- Images can be PNG, JPEG, GIF or SVG files in the job folder, named by their path: `<imagedata fileref="images/logo.png"/>`. Each needs an `<alt>`, which screen readers read. An SVG image cannot refer to other files, or have scripts or text of its own. Image hashes are recorded in the metadata.
- Before FOP runs, every image and background in the XSL-FO must resolve to a staged asset. Sheetfed takes **DRAFT** from the configured DocBook XSL installation's `images/draft.png` and ships the other presets as PNGs. It checks the watermark on each laid-out page and includes the image in the resource export when used. Caller stylesheets can use staged document images.
- Not supported yet: XInclude and other included files, `xml:base`, DTDs, custom entities and CDATA sections. Resolve them before publishing.
- `style`, `scripts`, `allowQuirksMode`, `page.border` and `page.padding` are only for HTML.

### Where each part is printed

`--layout <file>`, or `publishWithLayout(job, options)` in the library, also gives where each part of the document with an `xml:id` is printed, so that a program can find the part at a point on a page. `--intermediate <file>`, or `intermediate` in the library, gives the pages as FOP laid them out, in FOP's own [intermediate format](https://xmlgraphics.apache.org/fop/2.10/intermediate.html), so that a program can draw them without reading the PDF. See [decision 0029](docs/decisions/0029-where-each-part-is-printed.md).

To draw those pages, `--resources <folder>`, or `resources`, gives the fonts and images that they use, and `--glyphs <file>`, or `glyphs`, where each glyph of their text is printed. A program then needs no fonts or font metrics of its own. See [decision 0030](docs/decisions/0030-every-font-is-supplied.md).

```js
/** Requests the PDF and all DocBook layout exports for a caller-supplied job and options. */
import { publishWithLayout } from './src/publish.js'

const { pdf, layout, intermediate, glyphs, resources } = await publishWithLayout(job, options)
// layout.pages:     [{ page: 1, width: 595.28, height: 841.89, marking: null }]
// layout.regions:   [{ id: 'ac-2', page: 14, x: 56.7, y: 92.1, width: 481.9, height: 310.4, lines: [{ x, y, width, height }] }]
// layout.structure: { '14': 'ac-2' }, the part of each foi:struct-ref in intermediate
// intermediate:     FOP's XML bytes, unchanged
// glyphs:           [[[[0, 5560], [5560, 2770], null]]], for each page, each <text> of intermediate and each of its
//                   characters: [x, advance] in millipoints, in the text's own coordinates, or null for white space
// resources.fonts:  [{ id: 'Liberation Serif,normal,400', family, style, weight, name: 'LiberationSerif', sha256, bytes }]
// resources.images: [{ id: 'images/logo.png', mediaType: 'image/png', sha256, bytes }]
```

The command line writes `glyphs` as `{ "pages": glyphs }`. [examples/docbook/output](examples/docbook/output) has every one of these files for the DocBook example, with a table of its regions.

A font's `id` is how the intermediate format names it, by its `family`, `style` and `weight`, and `name` is its PostScript name, as the PDF names it. An image's `id` is its path in the job, as the intermediate format's `xlink:href` names it. The command line writes each file to `fonts/` or `images/` in the folder, named by its hash, and lists them in `resources.json`, with `file` instead of `bytes`.

Lengths are in points, from the top left of the page, and pages are numbered from 1. Each id has a region on each page that it is printed on, covering its lines and those of the parts inside it. Text in headers and footers, and text without an id around it, has no region. Sheetfed matches the intermediate format's text to the glyphs in the PDF, and refuses a layout that it cannot match. These exports describe the PDF before finishers run.

## HTML

HTML jobs are printed by a Chromium browser that the caller supplies. This is [examples/basic/job.json](examples/basic/job.json):

```json
{
  "document": "document.html",
  "styles": ["house.css"],
  "style": { "bodyFont": "sans-serif", "headingColor": "#1f2937" },
  "page": { "size": "A4", "orientation": "portrait", "margins": "20mm", "numbers": true },
  "target": { "type": "pdf", "date": "2026-12-01T00:00:00Z", "attachments": [] }
}
```

- `styles` lists CSS files, applied in order after the document's own styles.
- `style` sets CSS variables. `bodyFont` becomes `--body-font`, and your CSS decides how to use it.
- `scripts` runs scripts in order. If one sets `window.publishReady` to a promise, printing waits for it.
- `allowQuirksMode` allows a document that would be laid out in quirks mode. See [Missing characters and unsupported features](#missing-characters-and-unsupported-features).
- `page` also accepts `border` and `padding`. `page.parts` is DocBook only.

### Browser

The core never starts or looks for a browser. `browser` is a function that returns a new DevTools connection:

```js
/** Illustrates the asynchronous connection factory required by HTML jobs. */
async () => ({ send, on, close })
```

- `send(method, params, sessionId)` returns a promise.
- `on(method, listener)` passes event parameters to the listener.
- `close()` ends the browser, rejects unfinished calls and resolves when cleanup is done.

`src/chromium.js` (`sheetfed/chromium`) is an optional launcher for a Chromium executable you supply. The command line uses it for `--browser`. Custom connections could use a browser managed elsewhere, but only this launcher has been tested with a real browser. Use a new, isolated browser for each job, because `close()` may shut it down.

The core serves the job's files, refuses every other page request and limits how long printing takes, including connecting to the browser. Sheetfed never needs a network connection. The tests check that fetches, frames, workers, WebSockets and WebRTC cannot reach a local server. The launcher adds a temporary profile, a private pipe, `--password-store=basic` and a dead proxy, which is a second network block. Chromium's own sandbox stays on.

`--password-store=basic` stops Chromium using the Linux keyring. Without it, page loads stalled when publishing over SSH with a locked GNOME keyring and no display to unlock it; Chromium has [a report of a similar hang](https://issues.chromium.org/issues/343125281). The flag protects saved data less strongly, so the launcher deletes each job's profile when the browser closes. If Sheetfed itself is killed, the profile can be left behind. Do not use this flag with a normal browser profile. See [decision 0004](docs/decisions/0004-browser-launch.md).

This is **not a sandbox for untrusted documents or scripts**, and other network routes could exist, so also block network access outside the browser in production. **A custom connection must provide its own isolation**, including blocking network traffic that bypasses page interception, such as frames.

### Page layout

Use Chromium's CSS `@page` support for margins, headers, footers and page numbers. It has supported content in page margins, such as `@bottom-right`, since [version 131](https://developer.chrome.com/blog/print-margins). Do not use `position: fixed` for page headers, because it can cover content.

Choose the page size in the job, using a standard CSS name such as `A4` or `Letter`, or dimensions such as `210mm 297mm`. Job page settings replace the document's general `@page` settings. They do not replace its settings for `:first`, `:left`, `:right` or named pages, so landscape sections still work. `page.numbers` cannot be used if the document already uses `@bottom-right`.

**In Chromium, page rules in a later stylesheet win, even if they are less specific.** Put rules such as `@page :first` in the same stylesheet as your general `@page` rule, or in a later one. Page rules in `@layer` are refused. See [decision 0005](docs/decisions/0005-pagination.md).

Scripts can change the layout before printing. They cannot remove the real page margins if the job has markings.

### Contents page numbers

Add `data-sheetfed-page` to a link. Its text becomes the page number of the section it links to:

```html
<p><a href="#intro">Introduction</a> <a href="#intro" data-sheetfed-page></a></p>
<h1 id="intro">Introduction</h1>
```

The target must be a block with text or an image, such as a heading. The number is the page's position in the PDF, so these links cannot be used with CSS that changes the page counter.

### Footnotes

Put a `data-sheetfed-footnote` note where its number should appear. It can include formatting and links:

```html
<p>Some text.<span data-sheetfed-footnote>See <em>the guide</em>.</span></p>
```

Sheetfed numbers the notes and prints each one at the bottom of the same page as its number. To style them, use `.sheetfed-notes` (the group), `.sheetfed-note` (each note) and `.sheetfed-note-ref` (the numbers).

Every page leaves enough space for the largest group of notes. A note cannot continue on the next page. With the notes hidden, Sheetfed checks their space in the PDF and refuses the job if it contains any text or images. For example, contain floats in a block with `display: flow-root`, and make sure tall pictures fit above the notes. `<body>` cannot have top padding, or a top or bottom border.

Page numbers and footnotes can change where content is printed, so Sheetfed prints until nothing moves, then checks the final PDF. This makes these jobs slower. See [decision 0020](docs/decisions/0020-page-numbers-and-footnotes.md) for all the limits.

### Content check

Before printing, Sheetfed looks for content that could be lost, covered or hard to read. **If it finds any, it lists the problems and does not create a PDF.** For example:

```text
Some content could be lost or hard to read:
  <td> "Long value" is too wide for the page, or is off its edge
```

It finds problems such as wide tables, long words, boxes that hide text, covered, overlapping or invisible text, fixed headers, closed `details`, and page headers or footers that do not fit. The document's scripts are stopped before the check, so they cannot change the document afterwards. It also refuses content that is too wide even when Chromium could shrink the whole document to fit.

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

### Missing characters and unsupported features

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

## Markings

Markings are optional: a job without `markings` has none, as in both examples. With them, `classification` and `handling` are printed at the top and bottom centre of every page. A document can have different markings on different pages, named in `markings.pages`:

```json
"markings": {
  "classification": "OFFICIAL",
  "pages": { "annex": { "classification": "OFFICIAL: Sensitive" } }
}
```

Pages without their own marking use the usual one. Sheetfed does not know which marking content needs, or which marking scheme applies: the caller chooses compliant text, and the author chooses the right part or page name. Markings for names that are not used are refused.

- **DocBook:** a part chooses its marking with its `security` attribute, such as `<appendix security="annex">`. See [Pages, markings and images](#pages-markings-and-images).
- **HTML:** give each differently marked section a CSS page name, such as `<style>.annex { page: annex }</style>` and `<section class="annex">`. Each starts on a new page. **Put each section directly inside `<body>` as a normal block.** Sheetfed refuses layouts that could put content on a page with the wrong marking. Markings use the `@top-center` and `@bottom-center` page margin boxes, so the document cannot use those boxes. Other page headers and footers can be printed beside them if they fit. Sheetfed refuses the job if its margins are too small, or if it uses a style known to hide or change markings.

To change the style, use `--markings style.js`. To use a supplied font, set `font-family` to its name:

```js
/** Configures the default marking module's appearance and maximum line length. */
export default { style: { color: '#c00000', 'font-family': 'Arimo', 'font-size': '10pt' }, maxLength: 60 }
```

In the library, use `markings: createMarkings({ style, maxLength })` from `sheetfed/markings`. The default styles do not claim to meet any marking standard. To replace the module, supply a function that receives `job.markings` and returns page margin boxes, or `null` if the job has no markings. The name `''` is required, and is used for every page without its own marking. HTML can use any margin box, as in this example; DocBook supports only `top-center` and `bottom-center`:

```js
/** Maps caller-specific marking data to HTML page margin boxes. */
export default ({ level }) => ({ '': { 'top-left': { content: JSON.stringify(level), color: 'red' } } })
```

This is the DocBook example's chapter page again, published with [examples/docbook/marked.json](examples/docbook/marked.json). That job differs only in `"markings": { "classification": "UNOFFICIAL" }`, the marking for information that is not part of official work. The marking is printed at the top and bottom centre of every page, in the default style:

<p><img src="examples/docbook/output/marked-page-5.png" alt="Page 5 of the DocBook example, marked UNOFFICIAL at the top and bottom centre" width="300"></p>

## Policies

A policy is an optional function that can refuse a job before publishing starts. It throws an error or returns `false` to refuse the job. It receives a copy of the job, so it cannot change it. Any error refuses the job.

```js
/** Refuses a job that has no marking settings, before rendering starts. */
export default (job) => { if (!job.markings) throw new Error('A marking is required.') }
```

Use `--policy module.js` to add one to the command, and repeat it to add more. In the library, pass `policies`. This replaces the default policy, so include `environmentPolicy()` in the list to keep it.

The included **environment policy** gives administrators an optional way to limit markings to those that suit the environment. It helps prevent mistakes but is not a security boundary, because anyone who controls the environment or calling code can change it. The command always includes it, but it does nothing until it is turned on:

```sh
# Restrict classifications to the administrator's explicitly allowed values.
export STRICT_MARKINGS=1
export CLASSIFICATION="UNOFFICIAL|OFFICIAL|OFFICIAL: Sensitive"
```

You can also turn it on with `--strict`, or with `environmentPolicy({ strict: true })` in the library. Neither a job nor `strict: false` can turn off `STRICT_MARKINGS`.

- A classification is required and must exactly match a value in `CLASSIFICATION`.
- A handling marking (DLM) is optional. If present, it must exactly match a value in `DLM`.
- Separate values with `|`. An unset variable allows nothing, and there is no ranking.

Policies check the job. They do not check text in the document or changes made by finishers.

## Finishers

Finishers are supplied tools that change the PDF after FOP or Chromium prints it. Sheetfed does not add attachments itself, so attachments need one. Finishers run in order on the printed PDF. This example module passes the PDF through unchanged and declares no attachment handling:

```js
/** Example finisher module with an asynchronous PDF-processing hook. */
export default {
  name: 'example',
  handles: [],
  /**
   * Returns the supplied PDF unchanged; real finishers perform and validate their own work.
   * @param {Uint8Array} pdf Current PDF bytes.
   * @param {object} job Copy of the publishing job.
   * @param {Function} read Reads a named job resource.
   * @param {AbortSignal} signal Cancels the finisher's work.
   * @returns {Promise<Uint8Array>} PDF bytes for the next finisher or caller.
   */
  async run(pdf, job, read, signal) { return pdf }
}
```

A job with attachments is refused unless a finisher says it handles `attachments`. Sheetfed checks only that each finisher returns something that looks like a PDF; the finisher must check its own result.

Sheetfed's own content, page and layout checks apply **before finishers run**. A finisher can change what they checked, including the accessibility tags, markings and page positions. Where the delivered PDF needs checking, put a validating finisher last, after every converter and attachment step. See [decision 0034](docs/decisions/0034-validate-with-a-final-finisher.md).

Finishers and policies are code, so a job file cannot name them. Pass them to the library, or use `--finish module.js` with the finisher as the module's default export, and repeat the option to add more. `--finish` loads modules with `require()`, so they cannot use top-level `await`.

- `examples/finishers/attachments.js` exports a function that takes `PDFDocument` from pdf-lib.
- `examples/finishers/command.js` exports `external`, which wraps a command-line PDF converter, and `validation`, which wraps a final check. Both take a `name` and a `command` function returning `[executable, ...arguments]`. For conversion, the function receives `(input, output, job)`; for validation, `(input, job)`.

A validation command must leave its input unchanged, and exit non-zero if any check fails. The helper refuses a failure or a changed input, removes its temporary files, and returns the original PDF bytes on success. A validator that reports problems only in its output needs an adapter that gives a failing exit code. The caller chooses what the final check covers.

## PDF/A

For DocBook, set `target.conformance` to `"PDF/A-1b"`, `"PDF/A-2b"` or `"PDF/A-3b"`. It is optional; omitting it produces the usual PDF. Sheetfed asks FOP to render that profile and uses [veraPDF](https://verapdf.org/) to check the finished bytes against the chosen profile after metadata and all finishers. Publishing fails if veraPDF is missing, fails to run, cannot validate the file, or reports nonconformance. An attachment finisher must itself produce an attachment acceptable to the selected profile. PDF/A validation does not establish accessibility or the accuracy of document content.

Install the [veraPDF Greenfield CLI](https://docs.verapdf.org/install/) separately and add `"veraPdf"` to the DocBook tools JSON, with the path to its `bin/greenfield-apps-<version>.jar`, for example `"/opt/verapdf/bin/greenfield-apps-1.28.2.jar"`. The same setting can be supplied to `fop()` or as an override to `readToolsFile()`. Relative paths beginning with `./` or `../` are relative to the tools file. The published distributions do not currently bundle veraPDF; add its path to the distribution's tools file or provide a tools file with `--tools` or `SHEETFED_TOOLS`. Version 1.28.2 is covered by the PDF/A tests. Sheetfed runs its CLI through the configured Java without a shell and uses a private temporary configuration and PDF copy.

PDF/A-1b embeds complete fonts, which can make files larger and may be refused if a font cannot be embedded that way. Some documents, images, styles or finishers may not be compatible with a requested profile; the validation failure stops publishing. The `a` and `u` profiles and the Chromium HTML route are not supported by this option. See [decision 0039](docs/decisions/0039-validated-pdfa.md).

## Running and stopping

| | Command line | Library |
| --- | --- | --- |
| **Start: DocBook** | Job file, output path and `--tools` or `SHEETFED_TOOLS` | Job object, `root` and `fop` tools |
| **Start: HTML** | Job file, output path and `--browser` | Job object, `root` and a `browser` function |
| **Result** | A PDF file, or standard output if the output is `-` | PDF bytes |
| **Errors** | Message on standard error and an exit code | `JobError`, `PolicyError` or another error |
| **Stop** | SIGINT (Ctrl+C) or SIGTERM | `signal`, an `AbortSignal` |

| Exit code | Meaning |
| --- | --- |
| 0 | Published |
| 1 | Publishing failed, for example because of a tool, the browser, a missing file, a timeout or the disk |
| 2 | Invalid command, job or finisher setup |
| 3 | A policy refused the job |
| 130, 143 | Stopped by SIGINT or SIGTERM |

For file output, the command writes a temporary file beside the target and then renames it, so a failed write leaves any existing PDF unchanged. This does not guarantee the file survives a power failure. Standard output cannot be undone, so check the exit code before using it.

The first SIGINT or SIGTERM stops the job and cleans up. The included FOP adapter stops its Java processes, and the Chromium launcher closes the browser and deletes its temporary profile; a custom adapter or browser connection must stop its own. A second signal exits immediately and can leave files behind, as can SIGKILL. Finishers receive `signal` and must stop their own work.

One time limit covers the whole job, including policies and finishers. The default is 120 seconds. To change it, use `--timeout` (in seconds), or `timeout` in the library (in milliseconds). It cannot stop JavaScript that never pauses.

**In production:** use one Sheetfed process per job, and a new browser for each HTML job, as an unprivileged user, with CPU, memory and overall time limits. Use a private temporary folder that is cleared if a process is killed. Run Sheetfed in an environment that you control: Node's `NODE_OPTIONS` can load code into it. Retry exit code 1 only when the cause may be temporary; codes 2 and 3 need a change first.

**Updates:** Chromium's stable channel gets [a major version every two weeks and security updates weekly](https://chromium.googlesource.com/chromium/src/+/HEAD/docs/process/release_cycle.md). Update the browser separately from Sheetfed, then run the tests and compare sample PDFs. A distribution's DocBook tools change only with a new release. Fixing a version should make updates deliberate, not delay security fixes. To roll back, return to the last tested set of versions, unless that would bring back a security problem.

## Metadata

Sheetfed records how each PDF was made in its document information, which PDF viewers show as document properties. For the DocBook example, published from a checkout:

```text
Producer: Sheetfed development; Apache FOP 2.10
Sheetfed: {"sheetfed":"development","tools":"Apache FOP 2.10; Saxon-HE 9.9.1.5J; DocBook XSL 1.79.2; Java 21.0.13.1",
           "document":"document.xml sha256:c360…","styles":{"parameters":{"body.font.master":11},…},
           "page":{"size":"A4","margins":"20mm","numbers":true}}
```

- `tools` gives the versions of FOP, Saxon, DocBook XSL and Java. For HTML, `browser` gives Chromium's version and the source revision it was built from.
- Each job file is recorded with the SHA-256 hash of the bytes that were used, so a reader can check that they have the same document, images, stylesheets and scripts. For DocBook, `styles` are recorded as they are, and the caller's XSL stylesheets as `stylesheets`, by name and hash. For HTML, files that the document's files load, fonts and `style` values are not recorded.
- Names come from the job or Sheetfed's staged watermark assets. The watermark asset's hash is recorded when used.
- `page`, `markings`, `watermark` and `allowQuirksMode` are copied from the job. The marking text is recorded because records and data-loss-prevention systems can read it there. It stays in the metadata even if the pages' markings are later removed.
- For PDF/A, `Producer` retains FOP's value so it matches the XMP metadata; the Sheetfed entry still records its version and, in full metadata, the requested conformance profile.

Set `"metadata": "minimal"` to record only the versions and the files' hashes, without names or settings. The entries are added to the end of the PDF as a standard PDF update, so the bytes that FOP or Chromium wrote are unchanged. Finishers run afterwards and can change the metadata. See [decision 0023](docs/decisions/0023-metadata.md).

## Reproducibility

With `target.date` set, repeat runs in a fixed, tested environment have given identical bytes. A fixed date alone is not enough: keep the document, styles, fonts, tools and settings the same, and compare the output again after any change. Finishers must handle their own dates and IDs.

- **DocBook** uses only the fonts that the job and tools supply, so layout does not depend on discovering installed fonts. Keep the Java, FOP, Saxon, DocBook stylesheet and font versions fixed, and compare representative outputs across environments. A sample published on Windows 11 matched its Linux reference in page images, text positions and fonts, but not byte for byte. See [the evidence](docs/decisions/0037-rehearse-releases-and-require-distributions.md#desktop-and-visual-checks).
- **HTML** markings use a font installed on the computer unless their style names a supplied font, and text can fall back to installed fonts. Use the same operating system, Chromium build, installed fonts, CPU architecture and settings. Matching output between computers has not been tested. Chromium does not promise identical output between platforms or versions: its [test guide](https://chromium.googlesource.com/chromium/src/+/HEAD/docs/testing/writing_web_tests.md) says rendering depends on the graphics card, text system and settings, and the [`printToPDF` definition](https://github.com/ChromeDevTools/devtools-protocol/blob/master/json/browser_protocol.json) says nothing about reproducible output (both checked 2026-12-01). See [decision 0009](docs/decisions/0009-reproducibility.md) for the PDF library's limits.

## Develop and release

Sheetfed runs directly from source; there is no build step. To run the tests:

```sh
# Install the locked development validators, then test with the supplied browser and tools.
npm ci --ignore-scripts
BROWSER=/usr/bin/chromium FOP_TOOLS=ci/tools.json npm test
```

See [developing Sheetfed](docs/developing.md) for what the tests need, the pre-commit hook and the Docker checks, and [packaging and releasing](docs/releasing.md) for making packages and releases.

The separate [NIST SP 800-53 full-catalog fixture](test/fixtures/nist-sp800-53/README.md) tests large-document rendering, including assessment procedures. Run `FOP_TOOLS=ci/tools.json npm run test:catalog`; GitHub CI also runs it once before the browser suites. Its public-domain source and licence are retained with attribution and pinned hashes, and are excluded from application packages.

## Licence

Sheetfed uses the [MIT licence](LICENSE), which is in every package.

The Linux and Windows distributions also include third-party tools and fonts under their own licences. Each has their licence and notice files in `licenses/`, and its inventory records each part's version, source and licence. Chromium, finishers and other caller-supplied tools are not included and have their own licences.

## Name

Sheetfed is named after a sheet-fed printing press, which prints only the sheets it is given. No trademark check has been done yet. See [decision 0013](docs/decisions/0013-name.md).

Apache™ FOP is a trademark of the Apache Software Foundation. Chromium™ is a [Google trademark](https://about.google/brand-resource-center/trademark-list/). This project is not affiliated with or endorsed by either.
