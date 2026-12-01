# 0006: Print markings in page margin boxes

- **Status:** Accepted (portable, replaceable styles); Implemented (details). The strict mode decision was accepted, then replaced by [0017](0017-pluggable-policies.md)
- **Date:** 2026-12-01

## Context

An earlier version used Chromium's print header and footer. They were the same on every page and ignored supplied fonts. They could overlap page headers, and a marking could be taller than the space its style asked for. An empty custom footer also made Chromium print its own footer, which included an internal web address.

## Decision

Print markings in CSS page margin boxes. `src/markings` is a portable module that creates them and does not use the rest of Sheetfed. Callers can change its style and maximum text length, or replace it. The core contains no marking rules or styles. Jobs supply only the marking text.

**Different markings on different pages:** `markings.pages` gives a marking for each named page. A usual marking is also required, so that no page is left unmarked. If pages have different markings, Sheetfed refuses the job unless:

- each section is a normal block directly inside `<body>`, with no columns, floats, positioning, transforms or negative margins
- sections do not overlap, and their visible content stays inside them
- every element inside a section has the same marking as the section
- there are no fixed elements or positioned text added by CSS
- the document uses every page name that has a marking.

`data-sheetfed-allow-hidden` does not turn off these checks. Otherwise, hiding an element could put it on a page with the wrong marking.

**Protection:** Sheetfed stops the document's scripts, adds the markings last and resets their inherited styles. It measures every page header, footer and marking. It refuses the job if any do not fit, if the document uses a margin box reserved for markings, or if it uses a style known to hide or change them.

The included module uses the top and bottom centre boxes and allows up to 80 characters for each marking. These are defaults. The module does not claim to meet any marking standard.

**Original strict mode decision, replaced by 0017:** when `STRICT_MARKINGS` or the strict option is on, require a classification. It must exactly match a value in `CLASSIFICATION`, and any handling marking must match one in `DLM`. Values are separated by `|` and are not ranked. The check is in the function that creates the marking text and runs before the browser starts.

## Evidence

- Chromium did not always start a new page for a named page. In 7 of 22 first tests, content appeared on a page with the wrong marking. They included inline, floating, absolute and multi-column elements. In flex rows, grids and table cells, other content moved onto the marked page. This led to the section rules.
- The automated tests check 10 safe arrangements in real PDFs, with the two markings both ways round. They also check that 30 unsafe arrangements are refused.
- Document content did not cover a margin box in any of the four ways tried. Page rules and some inherited styles could hide or change markings.
- 82 styles were each tried on `html`, `body` and `@page` (246 combinations). Seven changed the marking without being refused. After fixes, none did. The main attacks are in the automated tests, which require a refusal or a marking that can be clearly seen.
- Markings used a supplied font. These checks passed on Debian's full browser and headless shell, except the 246 combinations and first 22 tests, which used only the full browser.

## Consequences

- Markings can use supplied fonts. To do this, set `font-family` in the marking style.
- A job with markings is refused if its page margins are too small for them.
- These checks are guard rails, **not a security boundary or a guarantee**. They cannot tell what marking content needs. An unknown CSS feature, or a Chromium change, could affect a marking. Cascade layer order is not modelled, but a document's use of a reserved box is refused even in a layer.
