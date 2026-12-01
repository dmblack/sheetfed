# 0005: Choose how pages are laid out

- **Status:** Proposed (Chromium layout, with paged.js optional)
- **Date:** 2026-12-01

## Context

Earlier work used paged.js because Chromium could lose or cover content. That risk is not acceptable. Requiring callers to supply paged.js has also been suggested.

That earlier work also wrapped wide content, and checked that all the text was present and fitted the page. These protections were separate from paged.js.

## Proposed decision

Use Chromium's page layout, and let callers supply paged.js or another layout script if they want one. Do not require paged.js. With either approach, [0019](0019-content-check.md) checks the result before printing.

## Evidence

Chromium 156.0.8078.79 was compared with paged.js 0.4.3 on the full browser. The content check was off for these results, so they show what each one does without it.

| Layouts | Chromium | paged.js |
| --- | --- | --- |
| 20 ordinary layouts, including long tables, flex, grid, floats and a header in the page margin | No problems found | No problems found in 19. A repeated table footer caused 43 repeated words |
| Fixed headers and footers | Covered text | No text covered |
| Text in wide tables, long words, code, fixed-height boxes, text that is cut short, and closed `details` | Lost text in most cases. Shrunk all the text to fit some wide tables | Lost text in most cases, and in some that Chromium kept |

**Why paged.js repeated words:** the test table had its `<tfoot>` before its rows in the HTML, which is valid. Chromium displays that footer below the rows. paged.js then put the first 43 rows on two pages. The repetition stopped when the same footer came after the rows, or was removed. This suggests that paged.js splits content in HTML order, but the exact line of code was not traced. The content check does not look for repeated text.

The latest stable paged.js release found was 0.4.3, from July 2023. Later versions were betas.

## Consequences

- paged.js alone does not prevent lost text, so requiring it would not remove the risk.
- Documents with fixed headers or footers must use page margin boxes or a suitable layout script.
- Callers choose the page size.
