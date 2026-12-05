# 0010: Write in plain JavaScript and release a Node binary

- **Status:** Accepted (plain JavaScript); Replaced (the binary) by [decision 0031](0031-release-an-npm-package.md), which releases an npm package instead
- **Date:** 2026-12-01

## Decision

Run plain JavaScript directly during development. For releases, bundle it with esbuild and use Node's single executable feature. Remove Node's symbols **before** building the binary. The binary ignores `NODE_OPTIONS`.

## Evidence

Measured with Node 26.13.0 on Linux x64. MB means one million bytes.

| Item | Size |
| --- | --- |
| Our bundled code | 0.02 MB |
| Node | 150.3 MB |
| Binary built with unmodified Node | 150.7 MB (144 MiB) |
| Binary built with stripped Node | 117 MB (112 MiB); 41 MB with gzip |

Node includes the V8 JavaScript engine, OpenSSL and 33.1 MB of language and locale data (ICU). Stripping the finished binary made it crash. Stripping Node first passed all seven command-line tests on both browsers.

## Consequences

- Users do not need to install Node, but they do need its C and C++ system libraries. Chromium, fonts and finishers are separate.
- Crash reports have less detail without Node's symbols.
- Node security fixes require a new binary.
- Node 26 marks this feature as ["active development"](https://nodejs.org/api/single-executable-applications.html). Its regular tests do not cover Alpine Linux or Intel Macs. We have tested only Linux x64.

## Alternatives

- **Custom Node build with less locale data:** could be much smaller, but we would have to build and patch Node ourselves.
- **Go or Rust:** probably much smaller, but not measured. It would need a rewrite and another way to run JavaScript finishers. Chromium would still be much larger than the publisher.
- **Source package:** smallest option, but users would need Node. `NODE_OPTIONS` could also load code into it.
