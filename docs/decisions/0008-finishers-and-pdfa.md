# 0008: Use finishers for attachments, and leave PDF/A to callers

- **Status:** Superseded in part by [0039](0039-validated-pdfa.md) for DocBook PDF/A; attachment handling remains in effect
- **Date:** 2026-12-01

## Context

Chromium cannot add attachments, and its `printToPDF` command has no PDF/A option. PDF/A is designed for long-term preservation. Sheetfed's [mission](../mission.md) is only to publish, so it does not require PDF/A.

## Decision

Finishers are supplied by the caller and change the PDF after printing, in order. A job with attachments is refused unless a finisher says it handles them.

PDF/A is outside Sheetfed's scope. It does not pass the mission's three questions:

1. **Part of publishing with Chromium?** No. The PDF would have to be changed after Chromium prints it.
2. **Has to be in the core?** No. A supplied tool can do it.
3. **Small and general?** No. It would add a converter, a validator and the rules of a particular standard.

The prototype's `target.conformance` setting has been removed. It looked like a promise, but Sheetfed only checked that a finisher said it handled conformance, not that the PDF met a standard. `target.attachments` remains because it lists files to include and does not claim that the PDF meets a standard.

## Evidence

- pdf-lib embedded a test attachment with identical bytes.
- In a test, Ghostscript 10.05.1 labelled its output as PDF/A but left out the output intent and removed the accessibility tags. A label alone does not prove conformance.

## Consequences

- Callers can create PDF/A with a finisher, but a job file cannot require it. They must add the finisher and check the result.
- Jobs that include `target.conformance` are now refused because the field is unknown.
- Sheetfed trusts what finishers say they handle. It only checks that their output starts like a PDF.
- Finishers are covered by the job's [time limit](0011-starting-and-stopping.md). They must handle stop requests, dates and IDs themselves.

## Review this decision if

Long-term preservation becomes part of the mission. One use that needs PDF/A is not enough, because a finisher can handle it.
