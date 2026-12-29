# 0039: Generate and independently validate optional DocBook PDF/A

- **Status:** Accepted and implemented
- **Date:** 2026-12-29
- **Supersedes in part:** [0008](0008-finishers-and-pdfa.md); supplements [0034](0034-validate-with-a-final-finisher.md)

## Decision

The owner requested optional PDF/A as a publishing feature and required validation of any delivered PDF/A result. This is an explicit exception to the mission's usual test for adding a standard-specific feature to the core: the core must enforce validation after the caller's last finisher for its requested result.

DocBook jobs can request PDF/A-1b, PDF/A-2b or PDF/A-3b in `target.conformance`. Sheetfed configures FOP for that profile and requires a caller-supplied veraPDF Greenfield application jar. After Sheetfed adds metadata and all finishers have run, it validates the exact bytes to be returned against the requested profile. Missing tools, process failure, an incomplete report, nonconformance or a changed validation copy refuse publication. HTML jobs cannot use this option.

The configuration and PDF copy used for validation are private to the job. PDF/A-1b uses full font embedding because FOP's subset fonts failed an independent CIDSet check. DocBook XSL's plain XMP title is expressed as a language alternative for these jobs; FOP's producer value is retained so that its document information agrees with its XMP metadata. Fixed dates are updated in the PDF/A metadata as well as the document information.

## Verification and limits

The PDF/A tests render each profile with FOP 2.10 and validate it with veraPDF 1.28.2. They also exercise fixed dates, reproducibility, a missing validator and damage introduced by a finisher. Other content may be refused by FOP or veraPDF. PDF/A conformance does not establish accessibility, exact content or layout preservation after a finisher. The distributions do not bundle veraPDF; callers install it and configure its jar. The `a` and `u` profiles are not included.
