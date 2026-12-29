# 0027: Keep the DocBook XSL stylesheets and FOP for print, not DocBook xslTNG

- **Status:** Accepted; Replaced by [decision 0038](0038-print-through-xsl-fo.md), which keeps the outcome and makes XSL-FO being made for pages the main reason
- **Date:** 2026-12-04

## Context

[Decision 0026](0026-publish-docbook-with-apache-fop.md) publishes DocBook with the DocBook XSL stylesheets for XSLT 1.0 and Apache FOP. Those stylesheets are mature, but they are no longer developed. Version 1.79.2, released on 2016-12-09, made no functional changes to 1.79.1, and no release has followed it.

Their successor is DocBook xslTNG: stylesheets for XSLT 3.0 that make HTML5. For print, xslTNG makes HTML that is ready for a CSS formatter for paged media. Its guide, version 2.8.5, updated on 2026-09-27:

- names two formatters for this, Antenna House and Prince
- says that "at present, the DocBook xslTNG Stylesheets are focused on CSS for print output"
- does not describe any XSL-FO output, and does not mention FOP

Both formatters that it names are commercial:

- Antenna House Formatter is licensed for each computer or server it runs on.
- Prince is free only for non-commercial use, and then adds a small logo to the first page of every PDF.

xslTNG's author wrote in 2022 that getting the final PDFs with open-source tools "is still a challenge". Sheetfed's open-source formatter for CSS paged media is Chromium, which can lose text where pages break without an error ([decision 0024](0024-check-the-finished-pdf.md)). Other open-source CSS formatters, such as WeasyPrint and Vivliostyle, have not been tried with Sheetfed.

Some well-known projects stopped writing their documents in DocBook:

- FreeBSD moved its books and articles to AsciiDoc in January 2021, to make contributions easier.
- Fedora moved its documentation from Publican, a DocBook toolchain, to AsciiDoc.

Their reason was writing by hand. Documents published with Sheetfed are often made from structured data ([mission](../mission.md)), where DocBook's strict structure, which a schema can check, is what matters. AsciiDoc can also be converted to DocBook, so it could be used before Sheetfed.

## Decision

1. Sheetfed publishes DocBook for print with the DocBook XSL stylesheets for XSLT 1.0 and FOP. It does not use xslTNG.
2. Every tool that Sheetfed needs must be open source and free to use for any purpose, including commercial and government use. Sheetfed does not need, and will not add a way of publishing that needs, a commercial formatter such as Antenna House or Prince.
3. Because the DocBook XSL stylesheets are no longer developed, Sheetfed treats them as a fixed dependency. The caller supplies them, Sheetfed records their version in each PDF, and the tests use 1.79.2. Sheetfed works around their problems in its own default house style, instead of waiting for fixes, as it already does for FOP ([decision 0026](0026-publish-docbook-with-apache-fop.md), step 4).
4. This is revisited if any of these happens:
   - xslTNG, or other stylesheets that are developed, can make XSL-FO.
   - An open-source CSS formatter publishes the same documents with all of Sheetfed's checks passing.
   - The DocBook XSL stylesheets stop working with a Java, Saxon or FOP version that Sheetfed needs.

## Consequences and limits

- Styles are written for the DocBook XSL stylesheets: their parameters, attribute sets and templates. They will not carry over to xslTNG, which is customised with CSS and XSLT 3.0. CSS written for HTML does not carry over either, although most XSL-FO properties have the same names as CSS properties.
- Problems in the DocBook XSL stylesheets will not be fixed upstream. Sheetfed or the caller must work around them.
- The stylesheets were tested with Saxon HE 9.9.1.5J and FOP 2.10. Newer versions of Saxon were not tried.
- A caller can still use xslTNG, or a commercial formatter, outside Sheetfed. Sheetfed only publishes what it can publish with open-source tools and check.

## Evidence

Checked on 2026-12-04:

- [DocBook XSL 1.79.2 release notes](https://cdn.docbook.org/release/xsl/1.79.2/RELEASE-NOTES.html), dated 2016-12-09, and the [release announcement](https://lists.oasis-open.org/archives/docbook-apps/201612/msg00011.html). Debian ships 1.79.2 (package 1.79.2+dfsg-7).
- [DocBook xslTNG guide 2.8.5, "Paged-media (print output)"](https://xsltng.docbook.org/guide/2.8.5/ch-using.html#print) and the [xslTNG home page](https://xsltng.docbook.org/).
- [Prince licence](https://princexml.com/purchase/license_faq): a free licence for non-commercial use adds a logo to the first page. [AH Formatter licensing](https://www.componentsource.com/product/ah-formatter/licensing): a licence for each standalone computer or server.
- Norman Walsh, [Printing with CSS](https://so.nwalsh.com/2022/25/printing-with-css), 2022.
- FreeBSD, [Migration of our website and documentation is completed](https://lists.freebsd.org/pipermail/freebsd-doc/2021-January/035099.html), 2021-01-25. Fedora, [Docs Project guides table](https://getfedora.org/wiki/Docs_Project_guides_table).
