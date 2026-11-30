# 0006: Print markings outside the document, with an optional strict mode

- **Status:** Accepted (strict mode); Implemented (how markings are printed)
- **Date:** 2026-12-01

## Decision

**Printing:** use Chromium's print header and footer. Marked jobs must set top and bottom margins of at least 15 mm, and each marking is limited to 80 characters.

**Strict mode:** when `STRICT_MARKINGS` or the strict option is on, require a classification. It must exactly match a value in `CLASSIFICATION`, and any handling marking must match one in `DLM`. Values are separated by `|` and are not ranked. The check is in the function that creates the marking text and runs before the browser starts.

## Evidence

- A full-page overlay with the highest `z-index` did not hide the header and footer.
- Document CSS replaced a marking placed in a CSS page margin box.
- Content stayed clear of 80-character markings on A4 with 15 mm margins.

## Consequences

- Strict mode is a **compliance convenience, not a security boundary**. Users can change their environment, and the project owner accepts this.
- It does not check text in the document, such as a typed "SECRET", or changes made by finishers.
- Very specific `!important` page rules can override the margins, and long markings may wrap on narrow pages.
