# 0023: Record how each PDF was made in its metadata

- **Status:** Accepted (contents, marking text, file names with a minimal option); Implemented (details)
- **Date:** 2026-12-03

## Context

A PDF made by Chromium only says `Skia/PDF m156` and a browser identifier without the full version. Nobody reading the PDF can tell that Sheetfed made it, which Chromium build was used, or which document, stylesheets and settings produced it. Reproducing or checking a PDF later needs that information. The metadata must stay short.

## Decision

Add two entries to the PDF's document information:

- **Producer:** `Sheetfed <version>; <browser product>`, such as `Sheetfed 2026.12.01-rc1; HeadlessChrome/156.0.8078.79`. Chromium's product name shows whether the full browser or the headless shell was used.
- **Sheetfed:** one line of compact JSON with the Sheetfed version, the browser's version and source revision, the document, stylesheets and scripts with the SHA-256 of the bytes used, and the job's `page`, `markings` and `allowQuirksMode` settings. Empty or unset settings are left out.

Record the names the job uses, never paths on the machine. Record the marking text, which already appears on every page and which other systems can read from metadata. `"metadata": "minimal"` records only the versions and hashes, for jobs whose file names or settings should not be in the file.

Do not hash the Sheetfed or Chromium executables. A release package is identified by its version and the hash in the release's `SHA256SUMS`. Chromium also uses shared libraries, resource packs and ICU data, so a hash of its executable would not identify the build, and hashing it would slow every job. Chromium's source revision identifies what it was built from.

Append the entries as a standard PDF update with a new document information object, index and trailer that points to Chromium's. Chromium's bytes and its original document information stay in the file unchanged. The PDF reader in `pdf.js` follows these updates.

## Evidence

- `pdfinfo` reads both entries, including non-ASCII marking text, and the hashes match `sha256sum` of the supplied files. Ghostscript opens the PDF without errors, and Poppler extracts its text.
- A repeat run with `target.date` still gives identical bytes, so the metadata does not change reproducibility.
- The tests check every entry, both levels, that paths outside the job folder are not recorded, and that a connection without a version is reported as an unknown browser.

## Limits

- Files that the document or stylesheets load, such as images, imported stylesheets and fonts, are not hashed. Neither are the job's `style` values.
- Finishers run after the metadata is added and can change or remove it. A PDF/A finisher, for example, may need to move it to XMP.
- The metadata says what Sheetfed was given. It does not prove that the PDF was not changed later. A signature or the release's attestation would be needed for that.
