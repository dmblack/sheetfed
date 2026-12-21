# 0033: Refuse resource-loading DocBook job styles

- **Status:** Accepted (refuse resource-loading style settings); Implemented (details)
- **Date:** 2026-12-07
- **Changes:** the unrestricted parameter and property interface in [0028](0028-styles-as-data.md). Supplements the file-source rule in [0007](0007-file-and-network-access.md).

## Context

XML escaping prevents a style value from becoming an XPath expression or an XSL instruction. A literal value can still be used as a filename by the supplied stylesheets or formatter.

The review reproduced this with DocBook XSL 1.79.2: a job's `bibliography.collection` parameter named an XML file outside the job folder. A valid bibliography entry with an empty title caused that file's text to appear in a successfully published PDF, without a caller-supplied XSL stylesheet. The ordinary file reader never saw the additional file, and its hash was not recorded.

Related interfaces include glossary and olink collections, secondary output files, generated graphics, highlighting configuration, and XSL-FO image and colour-profile properties. Checking only the reported bibliography parameter would leave these other interfaces available.

The owner chose to refuse resource-loading job style settings for now. Adding support for extra declared resources is a separate change.

## Decision

1. A job's declarative styles cannot set known parameters that select external resources, enable resource-loading extensions or write secondary files. This includes relative paths and settings whose values happen to point inside the job folder.
2. Attribute sets and roles cannot set `background`, `background-image` or `src`. Literal settings containing `url()`, `rgb-icc()` or `rgb-named-color()` are refused too. Ordinary font, colour, border, spacing and layout settings remain available.
3. The default house style disables external bibliography, glossary and olink selectors, secondary target output, generated icons, syntax highlighting and optional XSL extensions. Sheetfed stages the stock **DRAFT** artwork from the configured DocBook XSL installation or the packaged artwork for another built-in preset. The job can select a preset or use DocBook draft mode and source status.
4. Before layout, every generated graphic or background file reference must resolve to a staged document image or the managed watermark on a page body background. Other resource-loading property functions are refused. Inline foreign graphics cannot load independent images or styles, contain active elements or add unchecked SVG text. Their fragment references and embedded raster images remain self-contained. External hyperlink destinations remain links and are not treated as resources to fetch.
5. A source document cannot use `xml:base` to change how its resources resolve. Resolve those paths before publishing.
6. Caller-supplied XSL stylesheets remain trusted code, imported after the default house style. They can override its parameters, and can read and write files with the publishing process's permissions. The generated graphics check still applies to their FO output.

## Verification

- The reproduced declarative bibliography job is refused before any external tool starts.
- An upstream stylesheet's bibliography default is replaced before transformation; a local collection server receives no requests.
- Parameters for collection reads, generated assets, extensions and secondary writes are refused. Resource properties are checked through both attribute sets and roles.
- Generated FO refuses outside files, traversal, network URLs and undeclared local images before FOP lays out the document.
- Existing tests exercise ordinary styles and staged PNG and SVG images. A trusted caller stylesheet can still explicitly read a bibliography collection outside the job folder.
- Encoded spaces in staging URLs and the raw and quoted image URL forms are covered.
- Inline graphics cannot introduce external image or style references, scripts, event handlers or changed XML bases. Ordinary image descriptions containing literal `url(...)` text remain valid.

## Limits

These are restrictions on Sheetfed's supported job interface and generated graphics, not a process sandbox. The parameter policy was checked against the supplied DocBook XSL 1.79.2 stylesheets. New or customised publishing tools need their resource behaviour reviewed too. The Java tools still use their own resource resolvers, and trusted caller stylesheets retain their existing filesystem access.

Images containing external references remain subject to the separate SVG checks and their documented limits. Production callers must continue to supply trusted tools and apply the operating-system isolation required by their deployment.
