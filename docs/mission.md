# Mission

Sheetfed makes it convenient to publish an HTML document consistently with headless Chromium. It is a small, independent layer that knows nothing about the document's subject, and the caller supplies everything it needs.

## Why Sheetfed exists

Technical documents are often written as structured data, such as JSON, XML or YAML, and then converted to a readable format with tools such as XSLT. While developing documents this way, we found few non-commercial options that met our need for a document publishing pipeline.

Sheetfed was created to fill that gap with a small, open-source tool for the publishing step. Converting the source to HTML happens before Sheetfed, with tools the caller chooses.

This describes the experience that led to the project. It is not a market survey: other open-source publishing tools exist and may suit other needs.

## Scope

**Sheetfed only publishes.** It takes an HTML document and the caller's settings and produces a published document, currently a PDF.

It does not:

- write, convert or manage source content
- decide whether content is correct, approved or ready to publish
- store, archive, retain, track or otherwise manage published documents
- provide a records or data management strategy.

"Consistently" means using the same browser engine and a predictable process. It does not promise identical output on every system. See [decision 0009](decisions/0009-reproducibility.md).

## What belongs in the core

A feature belongs in the core only if the answer to all three questions is yes:

1. **Is it part of publishing with Chromium?** It prepares, controls or prints the document, or makes Chromium's own output consistent.
2. **Does it have to be in the core?** The caller or a supplied tool could not do it just as well.
3. **Does it keep Sheetfed small and general?** It does not add a dependency, or rules for a particular subject or industry.

If any answer is no, leave it to the caller or a supplied tool. Any exception needs a decision record that explains why.

**The included environment policy is the only agreed exception.** It helps administrators ensure that Sheetfed is used in line with its environment. It is optional, separate from the core, and can be replaced by library callers. The core only runs the policies it is given and does not know their rules. This exception does not set a precedent for other compliance features. See [decision 0017](decisions/0017-pluggable-policies.md).
