# 0002: Use Chromium to lay out and print documents

- **Status:** Accepted
- **Date:** 2026-12-01

## Context

Documents are HTML and CSS. We need paged PDF output from a maintained, open-source engine that can run without a display.

## Decision

Use headless Chromium through the DevTools `printToPDF` command. Electron is not needed.

## Evidence

Checked on 2026-12-01. Chromium links are fixed to 156.0.8078.79, the first version tested. All tests also pass on 156.0.8078.114. This evidence supports the decision. **It is not a certification, or an endorsement by Google.**

| Reason | Source |
| --- | --- |
| Open source under a BSD-style licence. Bundled third-party code has its own licences. | [Licence](https://chromium.googlesource.com/chromium/src/+/refs/tags/156.0.8078.79/LICENSE) |
| Stable Chrome gets a major version every two weeks, with weekly updates that include security fixes. Other distributors, such as Debian, set their own schedules. | [Release cycle](https://chromium.googlesource.com/chromium/src/+/refs/tags/156.0.8078.79/docs/process/release_cycle.md) |
| Has a documented sandbox, including seccomp on Linux. | [Design](https://chromium.googlesource.com/chromium/src/+/refs/tags/156.0.8078.79/docs/design/sandbox.md), [Linux](https://chromium.googlesource.com/chromium/src/+/refs/tags/156.0.8078.79/sandbox/linux/README.md) |
| Uses fuzzing to find security and stability bugs. | [Fuzzing](https://chromium.googlesource.com/chromium/src/+/refs/tags/156.0.8078.79/testing/libfuzzer/README.md) |
| Shares tests in both directions with the cross-browser web-platform-tests project. | [Web platform tests](https://chromium.googlesource.com/chromium/src/+/refs/tags/156.0.8078.79/docs/testing/web_platform_tests.md) |
| `printToPDF` is not marked experimental. | [Protocol](https://chromium.googlesource.com/chromium/src/+/refs/tags/156.0.8078.79/third_party/blink/public/devtools_protocol/domains/Page.pdl) |
| Supports page margin content and page counters (since version 131). | [Chrome: print margins](https://developer.chrome.com/blog/print-margins) |
| Provides a separate, smaller headless shell. | [Headless](https://chromium.googlesource.com/chromium/src/+/refs/tags/156.0.8078.79/headless/README.md) |

Our tests also pass on Debian's full Chromium and headless shell packages.

## Limits

- No promise of identical output between platforms or versions was found. Chromium's [test guide](https://chromium.googlesource.com/chromium/src/+/refs/tags/156.0.8078.79/docs/testing/writing_web_tests.md) says many pixel tests need different reference images for each platform. See [0009](0009-reproducibility.md).
- The tagged PDF and document outline options we use are marked experimental.
- Chromium cannot add attachments, and `printToPDF` has no PDF/A option. See [0008](0008-finishers-and-pdfa.md).
- Frequent security updates mean frequent retesting.

## Alternatives

- **Electron:** rejected. It adds a desktop application framework, and publishing needs only Chromium.
- **Other HTML-to-PDF and typesetting engines:** not compared for this project, so this record does not claim that Chromium is better than them.

## Review this decision if

Chromium removes or restricts `printToPDF`, we cannot keep up with security updates, or it no longer supports the [mission](../mission.md).
