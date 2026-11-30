# 0008: Use finishers for attachments and PDF/A

- **Status:** Accepted (finishers); Proposed (PDF/A requirements)
- **Date:** 2026-12-01

## Decision

Finishers are supplied by the caller and change the PDF after printing, in order. A job that asks for attachments or conformance is refused unless a finisher says it handles that feature.

**Proposed:** a PDF/A finisher must succeed only if a validator, such as veraPDF, passes its final output.

## Evidence

- pdf-lib embedded a test attachment with identical bytes.
- Ghostscript 10.05.1 labelled its output as PDF/A but left out the output intent and removed the accessibility tags. A PDF/A label therefore does not prove conformance.

## Consequences

- **PDF/A is not supported yet.** The required version, and whether to keep accessibility tags, are undecided.
- The publisher trusts what finishers say they handle. It only checks that their output starts like a PDF.
- Finishers are outside the publisher's time limit and must handle stop requests, dates and IDs themselves.
