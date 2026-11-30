# Design decisions

Start with the [mission](../mission.md). These records explain why the publisher works as it does, the evidence behind each choice, and its limits.

- **Accepted:** the project owner has confirmed this decision.
- **Implemented:** the code works this way, but the owner has not reviewed the decision separately.
- **Proposed:** this has not been agreed, and may not have been built.

Do not rewrite the decision in an accepted record. Add a new record that replaces it, and link the two. Evidence should include the version tested or the date checked. Use fixed links where possible. Test results without a link come from this project's automated tests or development checks. Not every development check is automated.

| Record | Decision | Status |
| --- | --- | --- |
| [0001](0001-independent-and-content-neutral.md) | Keep the publisher independent and content-neutral | Accepted |
| [0002](0002-chromium.md) | Use Chromium to lay out and print documents | Accepted |
| [0003](0003-caller-supplies-dependencies.md) | Let the caller supply every dependency | Accepted |
| [0004](0004-browser-launch.md) | Start Chromium with a private pipe, temporary profile and sandbox | Implemented |
| [0005](0005-pagination.md) | Use Chromium's page layout, with paged.js optional | Implemented |
| [0006](0006-markings-and-strict-mode.md) | Print markings outside the document, with an optional strict mode | Accepted (strict mode); Implemented (how markings are printed) |
| [0007](0007-file-and-network-access.md) | Load only files from the job folder | Implemented |
| [0008](0008-finishers-and-pdfa.md) | Use finishers for attachments, and leave PDF/A to callers | Accepted |
| [0009](0009-reproducibility.md) | Promise reproducible output only for a tested setup | Proposed |
| [0010](0010-node-and-single-binary.md) | Write in plain JavaScript and release a Node binary | Implemented |
| [0011](0011-starting-and-stopping.md) | Define clear results, errors and stop behaviour | Implemented |
| [0012](0012-build-release-and-update.md) | Build, release and update through GitHub | Accepted (public GitHub repository and development branch); Implemented (checks defined); Proposed (releases) |
| [0013](0013-name.md) | Name the project Sheetfed | Accepted |
| [0014](0014-mit-licence.md) | Use the MIT licence | Accepted |
| [0015](0015-no-container-support.md) | Do not support containers | Accepted (no support); Implemented (Docker for tests) |
| [0016](0016-mission.md) | Set a publishing-only mission | Accepted |
