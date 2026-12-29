# 0016: Set a publishing-only mission

- **Status:** Accepted
- **Date:** 2026-12-01

## Context

Possible features were being discussed before the project's purpose was agreed. Without a clear purpose, there was no consistent way to decide what belonged in Sheetfed.

## Decision

Adopt the [mission](../mission.md), including why the project exists, its publishing-only scope and the three questions for core features. Strict markings are the only agreed exception.

## Consequences

- PDF/A was originally outside scope; optional independently validated DocBook PDF/A is now supported. See [0039](0039-validated-pdfa.md).
- Advice about keeping published PDFs and their records has been removed. Hashes for Sheetfed's own releases remain, because they help people verify downloads.
- Changes to the mission need a new decision record.

## Evidence

The reason for the project comes from the project owner's experience, not a market survey. A quick check on 2026-12-01 found maintained open-source publishing tools, including WeasyPrint, Apache FOP, DITA Open Toolkit and Vivliostyle. They were not tested or compared with Sheetfed, so this project does not claim that there are no alternatives or that it is better than them.
