# 0006: Print markings outside the document

- **Status:** Accepted (portable, replaceable styles); Implemented (details). The strict mode decision was accepted, then replaced by [0017](0017-pluggable-policies.md)
- **Date:** 2026-12-01

## Decision

Print markings with Chromium's print header and footer. The core does not contain any marking rules or styles.

`src/markings` is a portable module that does not use the rest of Sheetfed. It creates the header and footer, and says how much space they need. Callers can supply its CSS, space and maximum text length, or replace it with their own function. The command uses `--markings` for this. The job supplies only the marking text, not its styles.

The core refuses the job if its page margins are smaller than that space. If a job asks for markings, the core also refuses it if the module does not return them.

The included module defaults to 15 mm of space at the top and bottom, and up to 80 characters for each marking. These are defaults, not the requirements of any marking standard. The module does not claim to meet one.

**Original strict mode decision, replaced by 0017:** when `STRICT_MARKINGS` or the strict option is on, require a classification. It must exactly match a value in `CLASSIFICATION`, and any handling marking must match one in `DLM`. Values are separated by `|` and are not ranked. The check is in the function that creates the marking text and runs before the browser starts.

## Evidence

- A full-page overlay with the highest `z-index` did not hide the header and footer.
- Document CSS replaced a marking placed in a CSS page margin box.
- With the default styles, content stayed clear of 80-character markings on A4 with 15 mm margins.

## Consequences

- Whoever supplies the styles must give enough space for them. Sheetfed reserves the space they give, but does not measure the markings.
- Very specific `!important` page rules can override the margins, and long markings may wrap on narrow pages.
- Chromium ignored a supplied font in its header and footer, so markings use a font installed on the host.
