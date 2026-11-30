# Sheetfed

Publishes an HTML document to PDF with headless Chromium™.

It is a thin layer with no npm dependencies. The caller supplies everything else: the browser, document, fonts, stylesheets, layout scripts, attachments and PDF tools. It knows nothing about where the document came from or what it contains.

**Status:** working prototype. All tests pass on Linux with Node 26, using Debian's `chromium` and `chromium-headless-shell` 156.0.8078.114. The job format may change. See the [design decisions](docs/decisions/README.md) and [release checklist](docs/release-checklist.md).

## Use

```sh
node src/cli.js examples/basic/job.json out.pdf --browser /usr/bin/chromium
```

```js
import { chromium } from './src/chromium.js'
import { publish } from './src/publish.js'

const pdf = await publish(job, {
  browser: chromium('/usr/bin/chromium'), // required
  root: './examples/basic',               // required; job paths cannot leave this folder
  finishers: []                           // optional
})
```

## Running and stopping

| | Command line | Library |
| --- | --- | --- |
| **Start** | Job file, output path and `--browser` | Job object, `root` and a `browser` function |
| **Result** | A PDF file, or standard output if the output is `-` | PDF bytes |
| **Errors** | Message on standard error and an exit code | `JobError`, `MarkingError` or another error |
| **Stop** | SIGINT (Ctrl+C) or SIGTERM | `signal`, an `AbortSignal` |

| Exit code | Meaning |
| --- | --- |
| 0 | Published |
| 1 | Publishing failed, for example because of the browser, a missing file, a timeout or the disk |
| 2 | Invalid command, job or finisher setup |
| 3 | Strict mode refused the marking |
| 130, 143 | Stopped by SIGINT or SIGTERM |

For file output, the command writes a temporary file beside the target and then renames it, so a failed write leaves any existing PDF unchanged. This does not guarantee the file survives a power failure. Standard output cannot be undone, so check the exit code before using it.

The first SIGINT or SIGTERM closes Chromium and deletes its temporary profile. A second one exits immediately and can leave files behind, as can SIGKILL. Finishers receive `signal` and must stop their own work. The time limit covers page loading and printing, but not finishers.

## Browser

The core never starts or looks for a browser. `browser` is a function that returns a new DevTools connection:

```js
async () => ({ send, on, close })
```

- `send(method, params, sessionId)` returns a promise.
- `on(method, listener)` passes event parameters to the listener.
- `close()` ends the browser, rejects unfinished calls and resolves when cleanup is done.

`src/chromium.js` is an optional launcher for a Chromium executable you supply. The CLI uses it for `--browser`. Custom connections could use a browser managed elsewhere, but only this launcher has been tested with a real browser. Use a new, isolated browser for each job, because `close()` may shut it down.

The core still serves job files, refuses other page requests and limits how long printing takes. The time limit starts after the connection opens. The launcher adds the temporary profile, private pipe, keyring setting and dead proxy, which is a second network block. **A custom connection must provide its own isolation**, including blocking network traffic that bypasses page interception, such as frames.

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

| Field | What it does |
| --- | --- |
| `fonts` | Loads each font file before layout. Publishing stops if one fails. |
| `styles` | Adds stylesheets, in order, after the document's own. |
| `style` | Sets CSS variables. `bodyFont` becomes `--body-font`, and your CSS decides how to use it. |
| `scripts` | Runs scripts, in order. If one sets `window.publishReady` to a promise, printing waits for it. |
| `page` | Sets CSS `@page` values: `size`, `orientation`, `margins`, `border` and `padding`. `numbers` adds "1 / 4". |
| `markings` | Prints `classification` and `handling` at the top and bottom of every page. `color` is optional. |
| `target.date` | Replaces Chromium's PDF dates so that output can be reproduced. If omitted, the current time is used. |
| `target.attachments` | Files to embed: `name`, `source`, and optional `mediaType` and `description`. Needs a finisher. |
| `target.conformance` | A level such as `PDF/A-2b`. Needs a finisher. |

Files must be inside the job folder, and symbolic links cannot point outside it. Missing files and blocked page requests stop publishing. The tests confirm that fetches, frames, workers and WebSockets cannot reach a local server. This is **not a sandbox for untrusted documents or scripts**; other network routes, such as WebRTC, have not been tested. Chromium's own sandbox stays on.

## Strict markings

This convenience check helps prevent accidental use of the wrong marking. It is not a security boundary, because anyone who controls the environment or code can change it.

```sh
export STRICT_MARKINGS=1
export CLASSIFICATION="OFFICIAL|SECRET"
export DLM="Example handling text"
```

Turn it on with `STRICT_MARKINGS`, `--strict` or `strict: true`. Neither the job nor `strict: false` can turn off `STRICT_MARKINGS`. Library callers can replace the environment by passing `env`.

- A classification is required and must exactly match a value in `CLASSIFICATION`.
- A handling marking (DLM) is optional. If present, it must exactly match a value in `DLM`.
- Separate values with `|`. An unset variable allows nothing. There is no ranking, so allowing `SECRET` does not allow `OFFICIAL`.

The check runs before the browser starts, in the same function that creates the marking text. It covers only the job's `markings`. It cannot detect "SECRET" written in the document, or changes made by finishers.

Chromium draws the markings above the document, so in testing a full-page overlay did not hide them. It **does not reserve space** for them. Marked jobs must therefore set `page.margins` to at least 15 mm at the top and bottom, and each marking is limited to 80 characters. These margins override ordinary document CSS. More specific `!important` page rules can still replace them, and very narrow pages may wrap long markings, so check those layouts.

## Pagination

| Approach | Result |
| --- | --- |
| Chromium `@page` | Page margins, margin boxes (such as `@bottom-right`) and page counters. Chromium has supported margin boxes since [version 131](https://developer.chrome.com/blog/print-margins). Start here. |
| [paged.js](https://pagedjs.org) | Optional, for layouts Chromium cannot handle or that need page elements in the DOM. See `examples/pagedjs`. |
| `position: fixed` headers | Avoid these: they repeat on each page without reserving space, so they can cover content. |

To use paged.js, put its `paged.polyfill.js` in the job folder and set `"scripts": ["before.js", "paged.polyfill.js", "after.js"]`. The core contains no paged.js code.

The publisher does not choose a page size by locale. The caller chooses, for example A4 for Australia or Letter for the US. Chromium accepts standard CSS names and dimensions such as `210mm 297mm`. paged.js has more named sizes, including A0 to A10, but no locale setting was found in version 0.4.3.

## Finishers

Chromium cannot add attachments or produce PDF/A, so these need a finisher. Finishers run in order on the printed PDF:

```js
{ name: 'example', handles: ['attachments'], async run(pdf, job, read, signal) { return pdf } }
```

A job that asks for attachments or conformance is refused unless a finisher says it handles that feature. The publisher checks only that each finisher returns something that looks like a PDF. The finisher must check its own result.

Finishers are code, so a job file cannot name them. Pass them to the library, or use `--finish module.js` with the finisher as the module's default export. Repeat the option to add more.

- `examples/finishers/attachments.js` exports a function that takes `PDFDocument` from pdf-lib.
- `examples/finishers/command.js` exports `external`, which wraps any command-line PDF tool.

**Sheetfed does not produce or check PDF/A.** Whether it should be part of Sheetfed is undecided and depends on the project's mission. `target.conformance` only requires a finisher that says it handles conformance. It does not check the result, and a PDF/A label alone does not prove conformance. See [decision 0008](docs/decisions/0008-finishers-and-pdfa.md).

## Reproducibility

With `target.date` set, repeat runs on the same machine gave identical bytes. Different Chromium versions or fonts can change the output. Finishers can too, and must handle their own dates and IDs.

Chromium ignored a supplied font in its header and footer, so **markings use a font installed on the host**. Text in the document can also fall back to an installed font if the supplied fonts lack a character. To reduce differences between machines, use the same operating system, Chromium build, installed fonts, CPU architecture and settings. Matching output between machines has not been tested.

**No Chromium guarantee of identical output was found**, either between platforms or between versions (checked 2026-12-01):

- Chromium's [test guide](https://chromium.googlesource.com/chromium/src/+/HEAD/docs/testing/writing_web_tests.md) says rendering depends on things such as the graphics card, text system and operating system settings. Its pixel tests often need different reference images for each platform.
- The `printToPDF` [protocol definition](https://github.com/ChromeDevTools/devtools-protocol/blob/master/json/browser_protocol.json) says nothing about reproducible output. It marks tagged PDFs and document outlines, which this project uses, as experimental.
- [Skia](https://github.com/google/skia/blob/main/include/docs/SkPDFDocument.h), Chromium's PDF library, says its threaded and PDF/A modes are not reproducible. The PDF setup code in [Chromium 156.0.8078.79](https://chromium.googlesource.com/chromium/src/+/refs/tags/156.0.8078.79/printing/common/metafile_utils.cc) does not turn on either mode. It does add the current time, which `target.date` replaces. This helps explain the repeatable results but does not guarantee them.

Treat byte-identical output as something to test for a fixed setup. Compare the results again whenever that setup changes.

## Test

The tests need Poppler (`pdftotext`, `pdftoppm` and `pdfinfo`).

```sh
BROWSER=/usr/bin/chromium npm test
```

Run the tests on each browser you support, because these are different programs:

- `chromium --headless` is the full browser without a visible window ("new" headless mode).
- `chromium-headless-shell`, or `chrome-headless-shell` from Google, is the smaller "old" headless mode. It has been [separate from Chrome since version 132](https://developer.chrome.com/blog/removing-headless-old-from-chrome).

There are 20 tests. The seven in `cli.test.js` run the real command, and most of them start a browser. They cover exit codes, output, finishers, failed writes and signals.

Of the 13 in `publish.test.js`, four do not need a real browser. Three check job rules or strict markings, and one uses a fake connection. The other nine launch `BROWSER`. One of them also checks the error for a browser that does not exist. The tests do not cover real paged.js, pdf-lib or Ghostscript; those were checked by hand with the full browser.

## Develop, build and release

**Develop:** run directly from source; there is no build step. Run `npm test` with each supported browser.

**Build:** `npm ci && npm run build` creates `dist/sheetfed`. This uses Node's [single executable](https://nodejs.org/api/single-executable-applications.html) feature, which Node 26 marks as "active development". esbuild is a build tool only and is not a runtime npm dependency. To test the binary:

```sh
SHEETFED=dist/sheetfed BROWSER=/usr/bin/chromium-headless-shell node --test test/cli.test.js
```

- The Linux x64 binary is 117 MB, or about 41 MB with gzip. Almost all of it is Node; our code is about 0.02 MB. The build strips Node first, using `strip` from binutils. Do not strip the finished binary: that made it crash.
- Users do not need to install Node or npm, but they do need the C and C++ system libraries that Node uses. **Chromium, fonts and finishers are not included.**
- `--finish` can load JavaScript modules and their installed dependencies from outside the binary. It uses `require()`, so modules cannot use top-level `await`.
- The binary ignores `NODE_OPTIONS`, so that variable cannot load code into it. Running from source does not have this protection.
- Building twice on the same machine gave identical files. Use the same Node and esbuild versions to repeat a build.
- Only Linux x64 has been built and tested. Node's regular tests of this feature do not cover Alpine Linux or Intel Macs.

**Check:** GitHub tests the source and binary on both browsers. Docker is used only to give these tests a known Debian system. Sheetfed [does not support running in containers](docs/decisions/0015-no-container-support.md). To run the same checks locally:

```sh
docker build -f ci/Dockerfile -t sheetfed-ci .
docker run --rm --init --network=none --shm-size=1g --cap-drop=ALL \
  --security-opt=no-new-privileges --security-opt=seccomp=unconfined \
  --security-opt=apparmor=unconfined sheetfed-ci
```

The two `unconfined` options let Chromium start its own sandbox. They are for testing only; see [decision 0012](docs/decisions/0012-build-release-and-update.md).

**Release (not set up yet):** from one commit, test the source and binary on each supported browser. Publish the binary with its SHA-256 hash, signature, licences (including Node's) and software bill of materials (SBOM).

**Run in production:** use one process and one browser per job, as an unprivileged user, with CPU, memory and overall time limits. Use a private temporary folder that is cleared if a process is killed. Record the job, the PDF's hash, and the tool, browser and font versions. Retry code 1 only when the cause may be temporary; codes 2 and 3 need a change first.

**Update:** Chromium's stable channel gets [a major version every two weeks and security updates weekly](https://chromium.googlesource.com/chromium/src/+/HEAD/docs/process/release_cycle.md). Update the browser separately from the publisher, then run the tests and compare sample PDFs. Fixing a version should make updates deliberate, not delay security fixes. To roll back, return to the last tested set of versions, unless that would bring back a security problem.

## Why `--password-store=basic`

Headless Chromium can still use the Linux keyring, where it normally keeps the key that encrypts saved data such as cookies. Page loads stalled when publishing over SSH with no display. GNOME Keyring was available over D-Bus, but its `login` keyring was locked, and there was no display for an unlock prompt. Cutting off D-Bus fixed the stall, and so did this flag. Chromium has [a report of a similar hang](https://issues.chromium.org/issues/343125281).

The flag stops Chromium using the keyring and protects its saved data less strongly. The launcher uses a new temporary profile for each job and deletes it when the browser closes. If the publisher itself is killed, that folder can be left behind. Do not use this flag with a normal browser profile.

## Licence

Sheetfed uses the [MIT licence](LICENSE). The binary also contains Node and the components built into it, which have their own licences. The build puts both licence files, `LICENSE` and `LICENSE-node.txt`, beside the binary. Include both when sharing it.

Chromium, fonts, finishers and other supplied tools are not included and have their own licences.

## Name

Sheetfed is named after a sheet-fed printing press, which prints only the sheets it is given. No trademark check has been done yet. See [decision 0013](docs/decisions/0013-name.md).

Chromium™ is a [Google trademark](https://about.google/brand-resource-center/trademark-list/). This project is not affiliated with or endorsed by Google.
