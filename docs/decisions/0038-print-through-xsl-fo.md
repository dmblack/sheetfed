# 0038: Print through XSL-FO, because it is made for paged publications

- **Status:** Accepted
- **Date:** 2026-12-28
- **Replaces:** [decision 0027](0027-docbook-xsl-and-fop-not-xsltng.md). The outcome is the same: the DocBook XSL stylesheets and FOP, not DocBook xslTNG. The main reason has changed, and so have the conditions for reopening the decision.

## Context

Decision 0027 kept the DocBook XSL stylesheets and FOP mainly because xslTNG's print output needs a commercial formatter. That is true, but it is not the main reason.

The main reason is the kind of language each route uses.

- **XSL-FO** is a W3C language for laying out pages. Page geometry, running headers and footers, footnotes, page-number references, and keeps and breaks are all part of the language. FOP lays the pages out once, and the PDF and Sheetfed's checks use that one layout ([decision 0026](0026-publish-docbook-with-apache-fop.md), [decision 0029](0029-where-each-part-is-printed.md)).
- **HTML and CSS**, including HTML5, are made for content that reflows on a screen. Pages are added on top, by the formatter. Every paged feature has to be supplied, worked around or checked afterwards.

Sheetfed has already paid for that difference.

- Chromium has no contents page numbers or footnotes, and knows the pages only after printing ([decision 0020](0020-page-numbers-and-footnotes.md)).
- Chromium lost text at page breaks in a real 428-page security plan, with no error ([decision 0024](0024-check-the-finished-pdf.md)).
- Chromium slices content that it cannot split, and moves offset content onto the page before ([decision 0025](0025-check-that-printed-text-can-be-seen.md)).
- Earlier work needed paged.js to make HTML paged ([decision 0005](0005-pagination.md)).
- The same DocBook printed as 388 pages through FOP and 482 through HTML and Chromium. Every page left the footnote space that the busiest page needed, the HTML route needed its own house style, and the two engines gave different page breaks ([decision 0026](0026-publish-docbook-with-apache-fop.md)).

Sheetfed's checks refuse what Chromium gets wrong. They cannot make HTML lay out pages correctly.

DocBook xslTNG prints by making HTML5 and CSS for a paged-media formatter. It therefore has the same problem as Sheetfed's HTML route, whatever formatter is used. The formatters its guide names, Antenna House and Prince, are also commercial (see the evidence in [decision 0027](0027-docbook-xsl-and-fop-not-xsltng.md)).

## Decision

1. **Sheetfed prints DocBook through XSL-FO.** It does not print DocBook through HTML and CSS: not through xslTNG, not through DocBook XSL's HTML output, and not through Chromium or any other CSS paged-media formatter.
2. The XSL-FO comes from the DocBook XSL stylesheets for XSLT 1.0. FOP lays it out.
3. Every tool that Sheetfed needs must be open source, and free to use for any purpose, including commercial and government use. Sheetfed does not need, and will not add a way of publishing that needs, a commercial formatter. This is a second reason, after point 1.
4. The DocBook XSL stylesheets are no longer developed, so Sheetfed treats them as a fixed dependency. The caller supplies them, Sheetfed records their version in each PDF, and the tests use 1.79.2. Sheetfed works around their problems in its own default house style instead of waiting for fixes, as it does for FOP.
5. This decision is reopened only if one of these happens:
   - xslTNG, or other stylesheets that are still developed, can make XSL-FO.
   - The DocBook XSL stylesheets stop working with a version of Java, Saxon or FOP that Sheetfed needs.

   An open-source CSS formatter that passes Sheetfed's checks no longer reopens it, as it would have under decision 0027. Passing the checks would not make HTML a language for pages.
6. This decision is about printing DocBook. The HTML route for HTML jobs stays as [decision 0026](0026-publish-docbook-with-apache-fop.md) left it. No new features will be added to make HTML behave like pages.

## Consequences and limits

- Styles are written for the DocBook XSL stylesheets: their parameters, attribute sets and templates ([decision 0028](0028-styles-as-data.md)). They will not carry over to xslTNG, which is customised with CSS and XSLT 3.0.
- Problems in the DocBook XSL stylesheets will not be fixed upstream. Sheetfed or the caller must work around them.
- Features that DocBook XSL lacks, such as xslTNG's newer HTML output, are not available through Sheetfed.
- A caller can still use xslTNG, an HTML route or a commercial formatter outside Sheetfed. Sheetfed publishes only what it can lay out as pages and check, with open-source tools.

## Evidence

- The evidence in decisions [0005](0005-pagination.md), [0020](0020-page-numbers-and-footnotes.md), [0024](0024-check-the-finished-pdf.md), [0025](0025-check-that-printed-text-can-be-seen.md) and [0026](0026-publish-docbook-with-apache-fop.md).
- [XSL 1.1, W3C Recommendation](https://www.w3.org/TR/xsl11/), 2006-12-05, which defines XSL-FO.
- The xslTNG, DocBook XSL, Prince and Antenna House evidence in [decision 0027](0027-docbook-xsl-and-fop-not-xsltng.md), checked on 2026-12-04.
