# 0032: Release self-contained distributions for Linux and Windows

- **Status:** Proposed. The first changes in Sheetfed itself are implemented: jar tools, Java settings, line endings and relative paths in a tools file
- **Date:** 2026-12-05
- **Changes:** the release contents in [decision 0031](0031-release-an-npm-package.md). Keeps [decision 0003](0003-caller-supplies-dependencies.md) for the package: Sheetfed's code still never looks for its tools.

## Context

The package ([decision 0031](0031-release-an-npm-package.md)) is about 0.1 MB, and has no dependencies. To publish DocBook, a user also needs Java, Saxon, Jing, FOP and its libraries, the DocBook XSL stylesheets, the DocBook schema and fonts, and for HTML, Chromium. Sheetfed was tested only with Debian's packages of these, and its tests named Debian's paths. On Windows there is no Debian:

- Debian's `fop` and `jing` are shell scripts. On Windows they would be `.bat` files, which Node does not run without a shell.
- Java on Windows takes its time zone from Windows, not from `TZ`, and tools end their lines with CR LF.
- Nothing had been tested on Windows.

A program that has its own runtime, such as an Electron program, can carry its tools with it. A user without one has to find and install about ten things, at versions that Sheetfed was not tested with.

## Decision

Each release has a self-contained distribution for each platform, beside the package, made from the same commit and with the same version:

| File | Platform | Contents |
| --- | --- | --- |
| `sheetfed-<version>.tgz` | Any with Node 26 | The package, as now. The caller supplies the tools |
| `sheetfed-<version>-linux-x64.tar.gz` | Linux, x64 | Self-contained |
| `sheetfed-<version>-win-x64.zip` | Windows, x64 | Self-contained |
| `sheetfed-<version>-<platform>.cdx.json` | One for each distribution | Its inventory |

Arm64 comes later, as another platform, once x64 works.

### Contents

```
sheetfed-<version>-linux-x64/
  bin/sheetfed            Runs the command line with everything below (sheetfed.cmd on Windows)
  node/                   Node 26, the official build for the platform
  java/                   Eclipse Temurin JRE 21 for the platform
  chromium/               chrome-headless-shell for the platform
  tools/                  FOP and its libraries, Saxon HE, Jing, the DocBook XSL stylesheets, the DocBook 5 schema,
                          the Liberation and DejaVu fonts, and tools.json, with paths relative to it
  app/                    The package, unchanged
  licenses/               The licence and notice files of every part
  inventory.json          The same inventory as the release's .cdx.json file
```

- Only `node/`, `java/`, `chromium/` and the launcher differ between platforms. `tools/` and `app/` are the same files on each.
- The launcher runs the bundled Node, without `NODE_OPTIONS`, with the bundled tools and Chromium, so `sheetfed job.json out.pdf` needs nothing else. `--tools` and `--browser` still choose others.
- A program that runs Sheetfed in its own Node, such as Electron, can import the package and use only `java/`, `tools/` and `chromium/` from a distribution. `bundledTools(folder)` in `sheetfed/fop` gives the tools from a `tools/` folder and a Java, so the program needs no tools file of its own.
- Chromium is included, though DocBook does not need it, so that HTML jobs also need nothing else. It is `chrome-headless-shell`, which Sheetfed already supports, and which has fewer system dependencies than the full browser. It is the largest part of each distribution.

### Where each part comes from

A lock file in the repository names each file that is downloaded: its URL, its SHA-256 hash, its version and licence, and the platform it is for. The build refuses a file whose hash does not match, and never downloads a version that the lock file does not name.

- Node, from nodejs.org. Temurin, from Adoptium.
- FOP, from Apache's own release, with its libraries. Saxon HE and Jing, from Maven Central.
- The DocBook XSL stylesheets and the DocBook 5 schema, from their projects' releases.
- The fonts, from the Liberation and DejaVu projects' releases.
- Chromium: `chrome-headless-shell` for the Chromium version that the release was tested with, from Chrome for Testing, if its licence lets us redistribute it as open source. Otherwise, a Chromium snapshot build of the same revision.

At first, each part has the version that Sheetfed was tested with on Debian: FOP 2.10, Saxon HE 9.9, Jing 20241231, DocBook XSL 1.79.2, the DocBook 5.0 schema, Liberation 2.1.5 and DejaVu 2.37. A new version of a part is a change to the lock file, tested like a change to the code.

### The inventory

Each distribution's inventory is a CycloneDX 1.6 bill of materials, like the package's: every file with its SHA-256 hash, and each part with its version, licence and source. It also declares what the distribution needs from the operating system, which it does not include, such as the Windows version, the C library on Linux, and the system libraries that Chromium and Java load. These are found by running the tests on a computer that has nothing else installed, not by guessing.

### How it is built and tested

- The distributions are put together on Linux, for both platforms, because it is only copying files. The archives have their files in order and fixed times, so that the same files give the same bytes.
- Each distribution is tested on its own platform, with nothing else installed: Linux in a container with only the declared system libraries, and Windows on GitHub's Windows runner. The tests use the launcher, and the library through the bundled Node.
- The package is also tested on Windows, with the tools from the Windows distribution, so that the tests no longer depend on Debian's paths.
- The release workflow signs every file and lists it in `SHA256SUMS`, as it does the package.

### Changes in Sheetfed itself

- `fop` and `jing` in the tools can be jar files, which Sheetfed runs with the tools' Java, as `java -jar`. Commands, such as Debian's `/usr/bin/fop`, still work. FOP's jars must be in one folder, so that its manifest finds its libraries, as Debian has them.
- Java is given its time zone, language and encoding as settings, not only from the environment, so that it gives the same results on Windows.
- Messages from the tools are read with either kind of line ending.
- Paths in a tools file that start with `./` or `../` are relative to the tools file's folder. `readToolsFile(file)` in `sheetfed/fop` reads such a file.
- The tests find every tool, browser and font from settings, not from Debian's paths.

## Evidence

- Debian's `/usr/share/java/fop.jar` and `jing.jar`, run with `java -jar`, passed all 33 DocBook and command-line tests, as Debian's `fop` and `jing` commands did. `ci/tools.json` now names the jars.
- Apache's own FOP 2.10 release, with its jars put in one folder, gave the same intermediate format and layout as Debian's FOP for a 10-page book with footnotes and tables. Its PDF differed only in its creation time and the document id made from it, as two runs with the same tools do. In Apache's own folders, `build/` and `lib/`, FOP's jar does not start, so the distribution puts them in one folder.

## Consequences

- Each distribution is large, mostly Chromium, Java and Node: probably 200 to 300 MB compressed. The package stays about 0.1 MB, and is still the way to use Sheetfed with tools that the caller manages.
- Sheetfed's releases now carry other projects' security fixes. A fix in Node, Java, Chromium or FOP needs a new Sheetfed release, whose only change may be the lock file.
- Sheetfed redistributes other projects' software, so each distribution must include their licences and notices, and the inventory must name them.
- A user can still replace any part, by giving their own tools file or browser.
- Tests on Windows are new, and may find problems that are not about paths.
