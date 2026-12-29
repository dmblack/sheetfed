# Supported inputs and validation

Sheetfed publishes a DocBook 5 or HTML document to PDF. Application data is converted to one of those formats upstream. This contract describes the current prototype; changes to the job format, tools or supported constructs must update the schemas, this document and the relevant tests together.

## Job schemas

The npm package and both platform distributions include two JSON Schema 2020-12 documents:

| Schema | Use |
| --- | --- |
| [job.schema.json](../schema/job.schema.json), exported as `sheetfed/job.schema.json` | Core job structure, including arbitrary marking data for a caller-supplied marking function |
| [default-job.schema.json](../schema/default-job.schema.json), exported as `sheetfed/default-job.schema.json` | The core structure plus `classification`, `handling` and `pages` for the default marking function with its default length limit |

Both describe required fields, unknown-field refusal, value types, the two forms of `styles`, engine-specific field combinations and the declarative style resource restrictions. The default profile also checks marking fields and page-name syntax. The schemas contain descriptions for authoring tools. They do not change the job or insert defaults.

Associate the schema through the editor or validator. Do not add `$schema` to the job: it is not a job field and the publisher refuses it. Keep both schema files from the same package version together. The default profile references `job.schema.json` relative to itself; a file-based loader can resolve it locally. In Ajv, register the core under the key `job.schema.json` before compiling the profile. No remote schema loader is needed.

From a checkout, use the reusable [authoring-check example](../examples/check-job.mjs):

```sh
# Install the locked development validators, with lifecycle scripts disabled.
npm ci --ignore-scripts
# Check the usual CLI job format, without starting a browser or DocBook tools.
node examples/check-job.mjs examples/basic/job.json
# Choose the core schema when a caller supplies its own marking data or length limit.
node examples/check-job.mjs path/to/job.json --core
```

The example returns 0 for a matching authoring schema and 2 for an invalid job or command. Ajv and its format assertions are development dependencies; Sheetfed's publishing runtime has no npm dependencies. Other validators must support the declared dialect and enable `date-time` format assertions to check the calendar date as well as its syntax. Runtime always checks that date.

Passing a schema check is a preliminary check. Publishing also checks:

- that files exist and stay within the job root, or were explicitly supplied by the caller;
- that attachment names are unique and an appropriate finisher was supplied;
- parameter and attribute-set names against the supplied DocBook XSL stylesheets, including parameters reserved for Sheetfed's page settings;
- actual page geometry, fonts, properties, document structure, references, marking placement and engine diagnostics;
- the engine's output using the checks and limits below.

Schema string lengths count Unicode code points. Existing runtime limits use JavaScript UTF-16 code units: at most 1,000 for a declarative style string and 80 for a default marking line. Supplementary characters use two code units, so a schema-valid string near those limits can still be refused. The core schema deliberately leaves custom marking fields and constraints to the supplied marking function. A custom maximum marking length needs the core schema or a caller-specific profile.

## Common job contract

Only `document` and `target.type` are required; the latter must be `pdf`. Unknown fields are refused. Optional fields and their descriptions are in the schemas and the [job reference](../README.md#job).

| Field or option | Contract |
| --- | --- |
| `document` | A filename. A case-insensitive `.xml` or `.dbk` suffix selects DocBook; every other suffix selects the HTML route. This dispatch does not establish that the bytes are a valid document. `.html` is the documented HTML entry point |
| Files | Library callers give `root`; the CLI uses the job file's directory. Files read through the job reader must remain inside it, including after resolving symlinks. `files` or `--file` can explicitly supply a name from elsewhere |
| `metadata` | `full` by default, or `minimal` |
| `fonts` | Each has `family` and `source`, with optional string `weight` and `style`. The selected engine checks whether it can use the font |
| `target.date` | A real calendar date in UTC with whole seconds, such as `2026-12-01T00:00:00Z`; fractional seconds, offsets and leap seconds are refused |
| `target.conformance` | DocBook only: `PDF/A-1b`, `PDF/A-2b` or `PDF/A-3b`; requires the veraPDF Greenfield jar in the tools configuration and validates the final PDF |
| `target.attachments` | Unique names with source filenames, plus optional media type and description. Requires a caller-supplied finisher that handles attachments |
| Extensions | Tools, executable XSL stylesheets, policies, marking functions and finishers come from the caller, never from executable-module fields in the job |

CLI output files must have distinct destinations and remain outside the `--resources` directory. The CLI checks directory symlinks and junctions before publishing, including destinations whose final names do not exist yet. Case-only name differences are checked against the destination filesystem's case behavior. Files are saved by atomic replacement, so a symlink at the final filename is replaced rather than followed.

There is no schema-version field or automatic migration. Use the schemas shipped with the Sheetfed version being called. A shape check does not open a document or establish that its content is suitable for publication.

## DocBook with Apache FOP

DocBook is the primary publishing route. It requires the supplied FOP tools and fonts, directly or from a platform distribution. The document must be UTF-8, in `http://docbook.org/ns/docbook`, with a document-component root accepted by Sheetfed: `set`, `book`, `part`, `reference`, `chapter`, `appendix`, `preface`, `article`, `glossary`, `bibliography`, `index`, `setindex`, `colophon`, `dedication` or `acknowledgements`. Jing validates it against the supplied DocBook schema. Invalid elements and attributes are refused through that validation; schema validity alone does not establish print support.

Java heap controls are trusted tool configuration, outside the job schemas. `fop()` and `readToolsFile()` accept `javaInitialHeapMb` and `javaMaxHeapMb`: non-negative safe integers in MiB, with `0` or omission leaving each JVM option unset. An explicit initial heap cannot exceed an explicit maximum. Nonzero controls require Jing and FOP jar paths and are passed as `-Xms`/`-Xmx` to all Java invocations, including veraPDF when used. Library overrides replace file values, including clearing them with `0`; CLI callers select a tools file with `--tools`. There are no Sheetfed heap environment-variable defaults or arbitrary JVM-argument settings. Heap controls are excluded from publication metadata and output identity, so callers should exclude them from publication cache keys. They limit each JVM's heap rather than total process or application memory.

Java memory exhaustion reported by a failing tool is a runtime failure with library error code `ERR_JAVA_OUT_OF_MEMORY`, or CLI exit code `1`, rather than an invalid-document refusal. The error retains its full `output`, `exitCode` and termination `signal`; its message includes the memory diagnostic even when that diagnostic precedes the displayed output tail. Abrupt operating-system termination without a Java allocation diagnostic is not sufficient to classify a failure as memory exhaustion.

Sheetfed's XML reader accepts ordinary escaped text and numeric character references, comments and processing instructions. DTDs, custom entities and CDATA sections are refused. Expand included content and convert CDATA to escaped text before publishing. XInclude, `xml:base`, entity-based images and file-backed text, audio or video are unsupported. The DocBook schema and stylesheets supplied as tools remain trusted caller resources.

| Job setting | DocBook behavior |
| --- | --- |
| `styles` | An object with optional `parameters`, `attributeSets` and `roles`. Values are literal strings, numbers or booleans; booleans become `1` or `0`. Property and role names follow the schema's syntax. Roles support only the listed elements that can be wrapped as a block or inline |
| Resource styles | Resource-loading parameters, properties and functions are refused. Collections, included resources, generated icons and watermark files cannot be enabled through declarative settings. See [0033](decisions/0033-refuse-resource-loading-job-styles.md) |
| Caller XSL | Executable customizations are supplied through `stylesheets` or `--stylesheet`, as trusted code. They run with the caller's file access. They can alter which source content is transformed |
| Page geometry | Default Letter with `0.4in` margins. Named sizes: A5, A4, A3, B5, B4, JIS-B5, JIS-B4, Letter, Legal and Ledger, case-insensitively. Explicit sizes take one length for a square or two for width and height, optionally followed by an orientation. Margins take one to four non-negative lengths. Units: `pt`, `pc`, `in`, `cm`, `mm`, `px` |
| `page.parts` | Orientations by `xml:id`, only for components that start new page sequences. IDs and placement are checked in the document. A table can use DocBook's `orient="land"` separately |
| Fonts | TrueType or supported OpenType fonts explicitly supplied by the job or tools. Weights: `normal`, `bold`, or strings `100` through `900` in steps of 100. Styles: `normal`, `italic`, `oblique`. No host-font lookup; missing families or faces are refused |
| HTML settings | `style`, `allowQuirksMode`, non-empty `scripts`, `page.border` and `page.padding` are refused. An empty `scripts` array is accepted |
| Markings | Named page markings selected through DocBook `security`, on components that start pages. Other elements cannot introduce a different marking. Unused named markings are refused |
| `watermark` | A document-wide preset with one of the exact values `DRAFT`, `SAMPLE`, `COPY`, `CONFIDENTIAL`, `DO NOT COPY` or `DO NOT DISTRIBUTE`. The preset takes precedence over DocBook XSL draft mode |
| Status-driven draft watermark | When the job omits `watermark`, `styles.parameters["draft.mode"]` controls **DRAFT**. `"maybe"` uses the nearest `status` on the component or its ancestors, `"yes"` forces draft pages, and `"no"` is the default |

Images are declared through `imagedata fileref`, with an accessible text alternative. PNG, JPEG, GIF and the checked static SVG subset are supported. Image paths use forward slashes with ASCII letters, digits, underscores and hyphens, plus dots after the first character of each segment; absolute paths, URLs, hidden segments and spaces are refused. A supplied SVG cannot have active content, text of its own or references to external files. These SVG checks cover known constructs and do not provide an isolation boundary for arbitrary graphics.

Before FOP layout, generated graphics and backgrounds must refer to staged document images or Sheetfed's managed watermark on a page body background. Sheetfed checks the expected watermark on each laid-out page and exports the image when used. Job and tool fonts are explicitly selected. FOP and stylesheet diagnostic failures stop publishing. The PDF checks compare text with the generated XSL-FO, check embedded fonts, page geometry, markings, page numbers and the implemented visibility conditions. With layout requested, intermediate-format positions are also matched against the PDF.

The text comparison begins at XSL-FO. A source paragraph omitted by a stylesheet is outside that comparison. This contract does not promise that every schema-valid DocBook construct can be transformed or checked, or that the transformation preserves every source element. See [0026](decisions/0026-publish-docbook-with-apache-fop.md) for the checks and limits.

## HTML with Chromium

HTML remains supported with a caller-supplied Chromium connection; the supplied launcher is tested with Chromium and Chromium headless shell. Use an HTML5 doctype. Quirks mode is refused unless `allowQuirksMode` is true; limited quirks mode is allowed. `.html` documents can declare a supported encoding; without a declaration or byte order mark, text must be UTF-8. CSS and script files must be UTF-8 or have a supported byte order mark. Job scripts are decoded as UTF-8, UTF-16LE or UTF-16BE according to their BOM, with UTF-8 as the default, regardless of filename extension. Invalid bytes are refused before that script is executed.

`styles` is an ordered list of CSS filenames. `style` sets CSS variables, and `scripts` runs job scripts before printing, waiting for `window.publishReady` when supplied. Job page settings replace general document page settings only where specified; omitted settings retain document rules and Chromium defaults. Named pages and page selectors still have their documented effects. `page.parts` is refused.

Not every browser feature is a supported print feature. Known unsupported constructs such as CSS `target-counter()`, `string-set`, `float: footnote` and page rules in layers are refused, with alternatives where available. Sheetfed's page references, footnotes and named markings have their own [documented layout limits](../README.md#contents-page-numbers).

The content checks compare expected DOM text with the engine's PDF and apply the implemented clipping and overlap checks. They do not validate image or canvas contents, form values, frame contents or CSS-generated text as source text. Those features are not all forbidden; their contents are outside the source-text comparison. `data-sheetfed-allow-hidden` and content treated as screen-reader-only also limit the checks. The original [content](decisions/0024-check-the-finished-pdf.md) and [visibility](decisions/0025-check-that-printed-text-can-be-seen.md) decisions describe these limits.

The supplied launcher and page interception restrict resource loading; custom browser connections must provide their own isolation. Documents, scripts and caller extensions are not made safe to run solely by passing a schema check.

## What a successful publish establishes

The built-in PDF reader supports the output that Sheetfed's tested Chromium and FOP paths generate. Existing PDFs and raw XSL-FO are not additional document input formats. A new renderer version or unexpected PDF/XML construct can cause refusal until compatibility is checked. The reader is not a general-purpose PDF validator.

Text comparisons normalize compatibility forms and case, and omit whitespace, control/format characters and dash punctuation. They cannot establish exact character fidelity, correct character order within every compared piece, full visual correctness, accessibility conformance or the correctness of the author's content. Review representative outputs whenever tools, fonts, styles or document constructs change.

Built-in text and layout checks and returned layout describe the engine output before finishers. A finisher can change it. For checks beyond the optional PDF/A conformance check, put a caller-supplied validating finisher last, as in [0034](decisions/0034-validate-with-a-final-finisher.md). When a supported PDF/A profile is requested, Sheetfed independently checks the final PDF after all finishers as described in [0039](decisions/0039-validated-pdfa.md). Reproducible bytes require a fixed tested environment and suitable dates; they are not guaranteed across systems.
