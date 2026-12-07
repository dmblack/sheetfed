# 0036: Publish the supported-input contract and job schemas

- **Status:** Accepted (supported inputs and job schema first; core schema plus default-markings profile); Implemented (documentation, packaged schemas and tests)
- **Date:** 2026-12-07
- **Completes:** item 5 of [0028](0028-styles-as-data.md)
- **Supplements:** the input and checking limits in [0021](0021-missing-characters-and-unsupported-features.md), [0024](0024-check-the-finished-pdf.md), [0025](0025-check-that-printed-text-can-be-seen.md), [0026](0026-publish-docbook-with-apache-fop.md) and [0033](0033-refuse-resource-loading-job-styles.md)

## Context

The job format was documented in the README and runtime validators. The JSON Schema promised for authoring integrations was still missing, while parser and renderer limits were spread across decision records. Callers needed a single place to distinguish accepted job data from a document that can actually be published and checked.

The owner chose to define that contract and publish schemas before reviewing parser architecture or dependency alternatives. They also chose a core schema plus a default-markings profile, preserving replaceable marking functions.

## Decision

1. Publish [supported-inputs.md](../supported-inputs.md) as the current input and validation contract. Keep it with the runtime, schemas and tests when supported inputs change. Document existing behavior; do not expand or remove an engine's support through this work.
2. Package JSON Schema 2020-12 files in `schema/`, exported as `sheetfed/job.schema.json` and `sheetfed/default-job.schema.json`. Both travel in the npm package and therefore in each distribution's unchanged `app/` folder. The profile references the core by its relative filename, so both can be loaded offline from the same package version.
3. Describe required fields, unknown-field refusal, types, document-suffix dispatch, engine-specific combinations and declarative style restrictions. Leave available stylesheet names, reserved page parameters, resource access, actual document/engine semantics and output validation to the existing runtime checks.
4. Keep core marking data extensible. The default profile describes `classification`, `handling` and `pages` with the default marking function's constraints. Custom marking functions or length limits use the core or a caller-specific profile.
5. Treat schema success as preliminary authoring validation. Do not add schema metadata to the job or change the runtime API. Schema defaults are annotations; the supplied example does not insert defaults, coerce values or remove fields. Enable calendar-date format assertions in the example and tests. Document the Unicode code-point versus runtime UTF-16 length distinction.
6. Use pinned Ajv and ajv-formats development dependencies to compile and exercise the schemas. Publishing keeps zero npm runtime dependencies. Install test dependencies before offline CI suites and from the existing npm cache in staged pre-commit snapshots. Provide a reusable authoring-check example rather than adding a validator dependency to the publishing path.

## Verification

Tests compare valid and invalid JSON fixtures with the actual job, style, marking and early publishing validators. They cover engine dispatch, allowed empty script lists, fonts, fields, resource settings, dates, custom markings, profile page names and the documented runtime-only checks. The package test runs the real pack script in an isolated folder, installs its tarball offline, imports both schema exports and confirms no runtime validators were installed. The example is exercised as a real child command.

The dialect and format behavior were checked against the official [JSON Schema core](https://json-schema.org/draft/2020-12/json-schema-core), [validation vocabulary](https://json-schema.org/draft/2020-12/json-schema-validation) and [Ajv dialect documentation](https://ajv.js.org/json-schema.html) on 2026-12-07.

## Limits

The schemas and document follow the current prototype. They do not promise format stability or automatic migrations. Validators that treat `format` only as an annotation can miss invalid calendar dates; the publishing runtime still refuses them. Schema success neither guarantees publishability nor validates the domain content, renderer behavior, final finisher output or PDF conformance.
