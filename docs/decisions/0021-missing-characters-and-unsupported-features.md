# 0021: Refuse missing characters and unsupported features

- **Status:** Accepted (missing characters); Implemented (unsupported features)
- **Date:** 2026-12-01

## Context

If no font has a character, Chromium prints a symbol that cannot be read. It also ignores print features that it does not support. Neither causes an error.

## Decision

**Missing characters:** check every page of the PDF that Chromium makes. If a character is missing, refuse the job. Give the page number, the character, where it is and the fonts that were requested. If the character cannot be identified, refuse the job anyway.

**Unsupported features:** check the original CSS, because Chromium discards what it does not support. Refuse the job, name each feature and suggest an alternative. **Do not remove or rewrite features**, because that could lose content without anyone noticing. This covers the features without Chromium support that were tested in [0005](0005-pagination.md), except for restarting page numbers.

Both belong in the core. Only the core has the original CSS, page and printed PDF together, and neither check adds a dependency.

## Evidence

- Chromium uses glyph 0 for each missing character. This was confirmed in text, CSS text, page headers, SVG and private-use characters.
- The tests also cover shadow DOM, faint text, footnotes and markings. Accents, common symbols and invisible characters are allowed.
- Unsupported features are found in style elements, linked and imported stylesheets, shadow DOM and `style` attributes. Comments and quoted text are ignored.

## Limits

- A font can contain a blank or wrong symbol for a character. This cannot be detected. Characters in images, or drawn as shapes instead of text, cannot be checked either.
- Unsupported features are found by name, so others could be missed. A feature that is not used, such as one for screens only, is also refused. Review the list when Chromium changes.
- Finishers run after these checks.
