# 0001: Keep the publisher independent and content-neutral

- **Status:** Accepted
- **Date:** 2026-12-01

## Context

Publishing was part of a larger authoring application, so the same output could not be produced without it.

## Decision

The publisher accepts an HTML document and knows nothing about where it came from or what it contains. It does not use OSCAL, Electron or code from the authoring application. Publishing policy, if needed, will be a separate library.

## Consequences

- Any application can use it. Converting source content to HTML is the caller's job.
- Output is not expected to match the earlier application byte for byte.
