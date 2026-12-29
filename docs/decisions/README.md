# Design decisions

Start with the [mission](../mission.md). These records explain why the publisher works as it does, the evidence behind each choice, and its limits.

- **Accepted:** the project owner has confirmed this decision.
- **Implemented:** the code works this way, but the owner has not reviewed the decision separately.
- **Proposed:** this has not been agreed, and may not have been built.

Do not rewrite the decision in an accepted record. Add a new record that replaces it, and link the two. Evidence should include the version tested or the date checked. Use fixed links where possible. Test results without a link come from this project's automated tests or development checks. Not every development check is automated.

Readiness to prepare the first release candidate does not change the individual statuses below. Review of remaining **Implemented** or **Proposed** decisions is tracked in the [stable-validation phase](../release-checklist.md#stable-validation).

| Record | Decision | Status |
| --- | --- | --- |
| [0001](0001-independent-and-content-neutral.md) | Keep the publisher independent and content-neutral | Accepted |
| [0002](0002-chromium.md) | Use Chromium to lay out and print documents | Accepted |
| [0003](0003-caller-supplies-dependencies.md) | Let the caller supply every dependency | Accepted |
| [0004](0004-browser-launch.md) | Start Chromium with a private pipe, temporary profile and sandbox | Accepted |
| [0005](0005-pagination.md) | Use Chromium's page layout, without paged.js | Accepted |
| [0006](0006-markings-and-strict-mode.md) | Print markings in page margin boxes | Accepted (portable, replaceable styles); Implemented (details). The strict mode decision was accepted, then replaced by [0017](0017-pluggable-policies.md) |
| [0007](0007-file-and-network-access.md) | Load files only from the job folder or the caller | Accepted (file sources); Implemented (details) |
| [0008](0008-finishers-and-pdfa.md) | Use finishers for attachments, and leave PDF/A to callers | Partly superseded by 0039 |
| [0039](0039-validated-pdfa.md) | Generate and independently validate optional DocBook PDF/A | Accepted |
| [0009](0009-reproducibility.md) | Support reproducible output without guaranteeing it | Accepted. The part about not checking PDFs has been replaced by [0020](0020-page-numbers-and-footnotes.md) and [0021](0021-missing-characters-and-unsupported-features.md) |
| [0010](0010-node-and-single-binary.md) | Write in plain JavaScript and release a Node binary | Accepted (plain JavaScript); Replaced (the binary) by 0031 |
| [0011](0011-starting-and-stopping.md) | Define clear results, errors and stop behaviour | Accepted |
| [0012](0012-build-release-and-update.md) | Build, release and update through GitHub | Accepted (GitHub and development-only Docker); Implemented (checks and release workflow). GitHub rehearsal verified through [0037](0037-rehearse-releases-and-require-distributions.md); tagged draft creation pending. Release contents replaced by 0031 |
| [0013](0013-name.md) | Name the project Sheetfed | Accepted |
| [0014](0014-mit-licence.md) | Use the MIT licence | Accepted |
| [0015](0015-no-container-support.md) | Do not support containers | Accepted |
| [0016](0016-mission.md) | Set a publishing-only mission | Accepted |
| [0017](0017-pluggable-policies.md) | Make policy checks optional and pluggable | Accepted (optional, pluggable checks); Implemented (details) |
| [0018](0018-date-versions.md) | Use dates as versions | Accepted (dates and release tags); Implemented (details); format changed by 0031 |
| [0019](0019-content-check.md) | Refuse to publish when content could be lost | Accepted (guard rails without guarantees); Implemented (details) |
| [0020](0020-page-numbers-and-footnotes.md) | Add contents page numbers and footnotes | Accepted (requirement); Implemented (details) |
| [0021](0021-missing-characters-and-unsupported-features.md) | Refuse missing characters and unsupported features | Accepted (missing characters); Implemented (unsupported features) |
| [0022](0022-text-encodings-and-quirks-mode.md) | Read text encodings correctly and refuse quirks mode | Accepted (refuse rather than replace characters; refuse quirks mode unless allowed); Implemented (details) |
| [0023](0023-metadata.md) | Record how each PDF was made in its metadata | Accepted (contents, marking text, file names with a minimal option); Implemented (details) |
| [0024](0024-check-the-finished-pdf.md) | Check the text in the finished PDF | Accepted (refuse missing, repeated and uncheckable text); Implemented (details) |
| [0025](0025-check-that-printed-text-can-be-seen.md) | Check that the printed text can be seen | Accepted (refuse cut off text and text printed over other text); Implemented (details) |
| [0026](0026-publish-docbook-with-apache-fop.md) | Publish DocBook with Apache FOP | Accepted (DocBook with FOP is the default way to publish; HTML with Chromium stays for now); Implemented (details) |
| [0027](0027-docbook-xsl-and-fop-not-xsltng.md) | Keep the DocBook XSL stylesheets and FOP for print, not DocBook xslTNG, and need no commercial tools | Accepted; Replaced by 0038 |
| [0028](0028-styles-as-data.md) | Give DocBook styles as data, in the DocBook XSL stylesheets' own terms | Accepted; Implemented. The JSON Schema is completed by 0036 |
| [0029](0029-where-each-part-is-printed.md) | Give where each part of a DocBook document is printed | Accepted (regions for each part with an id, from FOP's one layout); Implemented (details) |
| [0030](0030-every-font-is-supplied.md) | Supply every font, and give the fonts, images and glyphs that the pages use | Accepted; Implemented (details) |
| [0031](0031-release-an-npm-package.md) | Release an npm package, not a binary | Accepted; Implemented. npm release tests, assembly and provenance verified on GitHub through [0037](0037-rehearse-releases-and-require-distributions.md); tagged draft creation pending |
| [0032](0032-self-contained-distributions.md) | Release self-contained distributions for Linux and Windows | Accepted through 0035 (DocBook tools only, no Chromium). Linux and Windows release integration verified on GitHub through [0037](0037-rehearse-releases-and-require-distributions.md) |
| [0033](0033-refuse-resource-loading-job-styles.md) | Refuse resource-loading DocBook job styles and undeclared generated graphics | Accepted (refuse resource-loading style settings); Implemented (details) |
| [0034](0034-validate-with-a-final-finisher.md) | Validate delivered PDFs with a final caller-supplied finisher | Accepted (use a final validating finisher); Implemented (helper and documentation) |
| [0035](0035-require-tested-release-distributions.md) | Require tested npm, Linux and Windows packages in every release | Accepted; Implemented (gates, archive identity and assembly). GitHub rehearsal and provenance verified through [0037](0037-rehearse-releases-and-require-distributions.md); tagged draft creation pending |
| [0036](0036-publish-the-supported-input-contract.md) | Publish supported inputs and core/default-markings job schemas | Accepted; Implemented (documentation, packaged schemas and tests) |
| [0037](0037-rehearse-releases-and-require-distributions.md) | Rehearse release assembly without a release and require distribution checks before merging | Accepted; Implemented. Main ruleset, GitHub rehearsal and downloaded provenance verified for c4122afe; tag validation, draft creation and tagged recovery pending |
| [0038](0038-print-through-xsl-fo.md) | Print DocBook through XSL-FO, which is made for paged publications, not through HTML and CSS; need no commercial tools | Accepted |
