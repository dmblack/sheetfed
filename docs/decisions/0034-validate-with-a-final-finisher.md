# 0034: Validate delivered PDFs with a final finisher

- **Status:** Accepted for caller-supplied checks; supplemented by [0039](0039-validated-pdfa.md) for built-in final PDF/A validation
- **Date:** 2026-12-07
- **Supplements:** [0008](0008-finishers-and-pdfa.md) and the text and layout checks in [0024](0024-check-the-finished-pdf.md), [0025](0025-check-that-printed-text-can-be-seen.md) and [0026](0026-publish-docbook-with-apache-fop.md)

## Context

Finishers are expected to support attachments and metadata, changes to page content and layout, and potentially PDF/A conversion. Any such transformation can change properties that Sheetfed checked before finishing. In particular, a PDF/A label does not establish conformance, and a converter can remove accessibility tags or alter the page layout.

Sheetfed's PDF reader is deliberately limited to the publishing engines' output. Expanding it to inspect every converter's PDF format or implementing PDF/A rules would add a separate responsibility. The owner chose to use an explicit final validating finisher in the existing caller-supplied chain.

## Decision

1. Keep the current publishing API and finisher order. No separate core validation hook is added.
2. Describe Sheetfed's own text, page, font, marking and layout checks as applying to its engine output before finishers run. A returned layout also describes that earlier artifact.
3. Where final-artifact validation is needed, the caller puts a validating finisher last, after every converter, attachment step or other mutation. Its failure stops publishing. No later step may change the PDF and still rely on that validation result.
4. Provide a reusable `validation({ name, command })` example beside the existing `external` command finisher. It runs without a shell on a private PDF copy, observes cancellation, checks that the tool left its input bytes unchanged, and returns the original bytes only after success. Temporary files are removed on success and failure.
5. The command must exit non-zero for a failed requested check. Tools that report invalidity with a successful exit status need a caller-supplied adapter that interprets their report and returns failure. The helper cannot infer conformance from a label or a successful process exit alone.
6. PDF/A conversion, the selected profile and its conformance validator remain caller-supplied. Content preservation, accessibility, attachments and domain requirements may need additional checks; PDF/A validation alone does not establish them.

## Verification

Tests run real child commands to verify exact input bytes, successful byte preservation, rejection of a tool that changes its input, failure diagnostics and cleanup, cancellation, and conversion followed by a check of the converted artifact.

## Limits

The caller owns the finisher chain and its final position. Core does not require a validator, enforce which checks it performs, or claim that every delivered PDF is PDF/A. Caller-supplied finishers and validators remain trusted code. A later change to the chain needs its ordering and validation coverage reviewed.
