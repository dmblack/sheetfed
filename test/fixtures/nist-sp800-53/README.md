# NIST SP 800-53 full catalog — large-document fixture

This fixture is the complete **Electronic (OSCAL) Version of NIST SP 800-53 Rev 5.2.0 Controls and SP 800-53A Rev 5.2.0 Assessment Procedures**, created by the National Institute of Standards and Technology (NIST). It includes withdrawn controls as supplied upstream, all 20 families, 324 base controls and 872 enhancements, 1,600 parameters, 21,274 paragraphs and 202 back-matter resources. It is a public workload for checking large-document publishing, alongside application-specific SSP benchmarks.

## Source and licence

- Repository: [usnistgov/oscal-content](https://github.com/usnistgov/oscal-content).
- Pinned commit: [`f0de6d8d8c059d374f15e0ae07508d82e370fc1d`](https://github.com/usnistgov/oscal-content/tree/f0de6d8d8c059d374f15e0ae07508d82e370fc1d).
- Source path: `nist.gov/SP800-53/rev5/xml/NIST_SP-800-53_rev5_catalog.xml`.
- OSCAL version: `1.2.3`.
- `catalog.xml` is the original upstream file, renamed locally without changing its bytes. `LICENSE.md` is the unchanged upstream repository licence. Their sizes and SHA-256 hashes are recorded in [provenance.json](provenance.json) and verified before rendering.

Git attributes disable line-ending conversion for both upstream files, so Windows checkouts retain the same hashes. The original catalog's trailing whitespace is preserved too.

NIST places this content in the US public domain and dedicates copyright and related rights worldwide through **CC0 1.0 Universal**; see [the upstream notice](LICENSE.md). This applies to the NIST content in this fixture. Sheetfed and its fixture conversion/test code retain the project's MIT licence. The upstream content is supplied without warranties. Neither NIST nor its contributors endorse Sheetfed, this conversion or the benchmark results.

To retrieve exactly the same upstream bytes, run these commands from this directory:

```sh
# Download the pinned catalog and its original licence without using a moving branch or release alias.
curl --fail --location --output catalog.xml https://raw.githubusercontent.com/usnistgov/oscal-content/f0de6d8d8c059d374f15e0ae07508d82e370fc1d/nist.gov/SP800-53/rev5/xml/NIST_SP-800-53_rev5_catalog.xml
curl --fail --location --output LICENSE.md https://raw.githubusercontent.com/usnistgov/oscal-content/f0de6d8d8c059d374f15e0ae07508d82e370fc1d/LICENSE.md
```

## Test presentation

On 2026-12-09, Sheetfed added [catalog-to-docbook.xsl](catalog-to-docbook.xsl) to present this catalog as a DocBook 5 book for render testing. The original OSCAL is unchanged. This stylesheet is a fixture-specific presentation, not a supported OSCAL import interface or a lossless OSCAL exporter.

Each family becomes a chapter; each control and enhancement becomes a section. All parameters, parameter choices, statement and guidance paragraphs, assessment procedures, revision remarks and citations are included. Parameter insertions become links to their definitions, without assigning organization-specific values. Part headings are flattened within each control to avoid changing page indentation at every assessment nesting level. Internal references remain links; external references remain hyperlinks and are not downloaded. Sorting keys, other machine properties and party contact records are retained in the original XML rather than reproduced as prose.

Before publishing, the test compares ordered identifiers, every source paragraph, parameter insertion, selection choice, citation and control heading with the generated DocBook. Sheetfed then applies its normal validation and finished-PDF checks. An independent Poppler extraction verifies that every control/enhancement heading and guidance samples from AC-1, IR-4 and SR-12 reach the PDF; the book's table of contents is disabled so it cannot satisfy that check in place of the body.

## Run

From the repository root, with the DocBook tools, their fonts and Poppler installed:

```sh
# Verify the vendored bytes, convert offline and render the full catalog with the supplied Java tools.
FOP_TOOLS=ci/tools.json npm run test:catalog
```

The Java processes receive an initial heap of 128 MiB and a maximum heap of 2,048 MiB through Sheetfed's public adapter settings. This caps Java heap, not total process or container memory. Publishing has a ten-minute timeout; the outer test allows twelve minutes for conversion, PDF extraction and cleanup. Memory or rendering failures fail the test rather than skipping it or retrying with a larger heap.

The log reports page count, PDF size, elapsed time and Node's peak RSS separately from any exposed Linux cgroup-v2 container limit and lifetime memory peak. Node RSS does not include Java. A missing cgroup metric is reported as unavailable; an unlimited container is reported as `max`. These measurements do not establish a maximum supported SSP size or guarantee operation within a 4 GB container.

`ci/test.sh` runs this test once, sequentially before the browser suites, including in ordinary GitHub CI and release rehearsals. It is separate from `npm test` and the pre-commit browser passes because it does not use a browser and has a much larger resource budget. The source fixture is checked into Git, so the render itself needs no network. Fixtures and generated PDFs are not included in npm packages or the application distributions. Generated DocBook/PDF files are temporary and removed after the test.
