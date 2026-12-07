# 0005: Use Chromium's page layout, without paged.js

- **Status:** Accepted
- **Date:** 2026-12-01

## Context

Earlier work used paged.js because Chromium could lose or cover content. The project owner decided that paged.js is not needed if Sheetfed has its own protection.

## Decision

Use Chromium's page layout. Do not include, require or document paged.js. [The content check](0019-content-check.md) provides the protection.

Callers can still supply their own layout scripts. Scripts that remove the real page margins, including paged.js, cannot be used with markings. Sheetfed refuses those jobs because there is no space for the markings.

## Evidence

Chromium 156.0.8078.79 was compared with paged.js 0.4.3 on the full browser, with the content check off.

- **Protection:** paged.js avoided covering text with fixed headers and footers. In most other risky layouts it also lost text, and in some it lost text that Chromium kept. The content check now refuses the cases where Chromium lost or covered text.
- **Repeated text:** a table with its `<tfoot>` before its rows had its first page of rows repeated. This stopped when the footer came after the rows, or was removed. Chromium did not repeat them.

Each feature below was checked in a real PDF:

| Feature | Chromium | paged.js |
| --- | --- | --- |
| Page numbers and totals; `:first`, `:left` and `:right` pages | Yes | Yes |
| Named pages with different sizes and headers | Yes | Yes |
| Orphans and widows, links and PDF bookmarks | Yes | Yes |
| Repeated table headers and footers | Yes | No |
| **Page numbers of links, such as in a table of contents (`target-counter`)** | **No** | Yes |
| **Text of link targets (`target-text`)** | **No** | Yes |
| **Section titles in page headers (`string-set`)** | **No** | Yes |
| **Elements moved into page headers (`position: running()`)** | **No** | Yes |
| **Footnotes (`float: footnote`)** | **No** | Yes |
| **Blank pages that make a section start on the right, and their styles (`:blank`)** | **No** | Yes |
| **Numbered pages (`:nth()`)** | **No** | Yes |
| Dotted leaders (`leader()`) | No | No |
| Restarting page numbers | Only with `@page` `counter-reset` in this test | Only with `counter-reset` on an element |

Crop marks and bleed did not change the page boxes in a Chromium PDF. They were not tested in paged.js.

## Consequences

- Sheetfed adds page numbers for links and footnotes itself. See [0020](0020-page-numbers-and-footnotes.md).
- Other features marked **No** for Chromium cannot be used. They are refused instead of being ignored. See [0021](0021-missing-characters-and-unsupported-features.md).
- A named page can have a fixed section title, and link text can be written in the HTML.

### Order of page rules

In Chromium 156.0.8078.79, tests of real PDFs in both browsers showed that `:first`, `:left`, `:right` and named page rules only outrank general `@page` rules **in the same stylesheet**. A later stylesheet wins, even if its rule is less specific. Layers did not follow the order that CSS defines.

- The content check uses the order that Chromium uses, and page rules in layers are refused.
- Job page settings replace the document's general page settings. They do not replace its `:first`, `:left`, `:right` or named page settings. Before this change, they could turn off the document's landscape pages.
