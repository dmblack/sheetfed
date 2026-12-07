# 0032: Release self-contained distributions for Linux and Windows

- **Status:** Accepted (required release contents confirmed in [0035](0035-require-tested-release-distributions.md)). Implemented and tested on Linux and on GitHub's Windows Server 2025 runner: the changes in Sheetfed itself, the lock file, both distributions and their inventories. Release integration is implemented in 0035 and awaits a complete GitHub rehearsal. Ordinary Windows 10 or 11 computers and folders with spaces still need checking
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
  node/                   Node 26: the program from the official build for the platform, without npm
  java/                   Eclipse Temurin JRE 21 for the platform
  tools/                  FOP and its libraries, Saxon HE, Jing, the DocBook XSL stylesheets, the DocBook 5 schema,
                          the Liberation and DejaVu fonts, and tools.json, with paths relative to it
  app/                    The package, unchanged
  licenses/               The licence and notice files of every part
  inventory.json          The same inventory as the release's .cdx.json file
  README.txt              How to run it
```

- Only `node/`, `java/`, the launcher and the path of Java in `tools.json` differ between platforms. The rest of `tools/`, and `app/`, are the same files on each.
- The launcher runs the bundled Node, without `NODE_OPTIONS`, with the bundled tools, so `sheetfed job.json out.pdf` needs nothing else for DocBook. It gives the tools in `SHEETFED_TOOLS`, which the command line uses when `--tools` is not given, so `--tools` still chooses others.
- A program that runs Sheetfed in its own Node, such as Electron, can import the package and use only `java/` and `tools/` from a distribution: `readToolsFile('<distribution>/tools/tools.json')` from `sheetfed/fop` gives the bundled tools, with the bundled Java.
- Chromium is not included for now. DocBook does not need it, and HTML jobs, the older way to publish, still work with a browser given by `--browser`. No build of Chromium's headless shell was found that is released for both platforms and is plainly open source (see the evidence), so including it is decided later.

### Where each part comes from

A lock file in the repository, `ci/distribution/parts.json`, names each file that is downloaded: its URL, its SHA-256 hash, its version and licence, and the platform it is for. The build refuses a file whose hash does not match, and never downloads a version that the lock file does not name.

- Node, from nodejs.org. Temurin, from Adoptium.
- FOP, from Apache's own release, with its libraries. Saxon HE and Jing, from Maven Central, with their licence texts from Mozilla and Jing's repository, because the jars have none.
- The DocBook XSL stylesheets and the DocBook 5 schema, from their projects' releases.
- The fonts, from the Liberation and DejaVu projects' releases.

At first, each part has the version that Sheetfed was tested with on Debian: Temurin 21.0.13.1+2, FOP 2.10, Saxon HE 9.9 (9.9.1-8, the last of 9.9, where Debian has 9.9.1-5), Jing 20241231, DocBook XSL 1.79.2, the DocBook 5.0 schema, Liberation 2.1.5 and DejaVu 2.37. Node is 26.14.0. A new version of a part is a change to the lock file, tested like a change to the code.

### The inventory

Each distribution's inventory is a CycloneDX 1.6 bill of materials, like the package's: every file with its SHA-256 hash, and each part with its version, licence and source. It also declares what the distribution needs from the operating system, which it does not include, such as the Windows version, the C library on Linux, and the system libraries that the bundled programs load. These are found by running the tests on a computer that has nothing else installed, not by guessing, and are kept in `ci/distribution/needs.json`. On Linux, the build reads every bundled program, and refuses one that loads a library that `needs.json` does not declare, unless `needs.json` says that Sheetfed never loads that program and why. The inventory marks those files.

### How it is built and tested

- `ci/distribution/build.js` puts the distributions together on Linux, for both platforms, because it is only copying files. `make distributions` makes both, from the package. The archives have their files in order and fixed times, so that the same files give the same bytes.
- Each distribution is tested on its own platform, with nothing else installed: Linux in a container with only the declared system libraries, and Windows on GitHub's Windows runner, by `.github/workflows/distribution.yml`. `ci/distribution/check.js` runs the launcher, and the tests that need no browser run with the bundled Node and tools, with Poppler added to read the PDFs.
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
- The tests no longer use Debian's paths. They take the browser from `BROWSER`, and the DocBook tools and every font from the tools file in `FOP_TOOLS`, and need only Poppler on the `PATH`. A test that makes a symbolic link skips that check where Windows does not let the user make links.
- Chrome for Testing's `chrome-headless-shell` 158.0.8127.107, for Linux and Windows, is about 130 MB compressed and 295 MB unpacked. Its licence file, `LICENSE.headless_shell`, is the Chromium project's BSD licence, followed by the licences of the other software in it, some of which are LGPL. But its `ABOUT` file says "Google Chrome. Copyright 2026 Google LLC. All rights reserved." and "See the Terms of Service at chrome://terms." The full Chrome for Testing browser has the same text and is not used.
- Chromium's own snapshot builds are open source, but are untested builds of each day's code, with no security fixes of their own, and the Windows snapshots have no headless shell, only the full browser, at about 490 MB compressed.
- The Linux headless shell's `deb.deps` lists the Debian packages that Chrome needs, such as libnss3, libgbm1 and libgtk-3-0.
- Other packagers report that the full Chrome for Testing browser is under Google's terms of service. That was not checked here, because only the headless shell was considered.
- Debian's DocBook XSL stylesheets for FO are the same files as the project's release. Of the folders that FO uses, only a Norwegian language file differs. Debian's `docbook.rng` is the same file as the one in `docbook-5.0.zip` from archive.docbook.org.
- Debian builds its Liberation and DejaVu fonts from their sources, so its font files differ from the projects' releases at the same versions. With all the parts from the lock file instead of Debian's, the 10-page book gave the same intermediate format and layout, and all 126 DocBook, command-line, markings and tools tests passed.
- The Linux distribution was 124 MB, and the Windows distribution 109 MB. Node's program is 153 MB unpacked on Linux, and Java 167 MB. Making each twice gave identical bytes, and both inventories were valid under the CycloneDX 1.6 schema.
- In the Docker image `debian:trixie-slim`, with nothing installed, Node did not start: it needs `libatomic.so.1`. With only `libatomic1` added, the launcher published a DocBook job with the same layout and text as Debian's tools, with its layout, glyphs and resources, and every font from the distribution. With Poppler added too, the 41 tests that need no browser passed with the distribution's Node and tools.
- The bundled Java has three libraries that load X11 or ALSA: its windows, its start-up image and its sound. Java runs headless, so it does not load them, and the X11 and ALSA libraries are not needed.
- On GitHub's Windows Server 2025 runner, the Windows distribution's launcher published a DocBook job with only Windows' own folders on the `PATH`, so with no Node, Java or tools of the computer. The 41 tests that need no browser passed with the distribution's Node and tools, with Poppler from conda-forge. All the tests, with the runner's Chrome for HTML, passed, except three that do not apply to Windows: two stop Sheetfed with a signal, and one limits a file's size with bash.
- The first runs on Windows found only problems in the tests, not in Sheetfed: Poppler and pdfinfo end lines with CR LF on Windows; Node's temporary folder there is `TEMP` or `TMP`, not `TMPDIR`; Windows has a font with Egyptian hieroglyphs, which the tests had used as a character that no font has, so they now use a Unicode noncharacter; Chrome took longer to start than one time limit allowed; and in Windows' fonts, words of thin digits had 55 to 58% of the usual word's ink, under the 60% at which the tests' layout check called a word hidden, so it is now 40%. Covered text has almost none.
- Maven Central once answered 404 for the Saxon jar, which it has. The build tries a failed download twice more, and the hash decides whether the file is right.

## Consequences

- Each distribution is large, mostly Java and Node: 124 MB for Linux and 109 MB for Windows. A smaller Java, made with `jlink` from only the modules that FOP, Saxon and Jing use, could save much of Java's part later. The package stays about 0.1 MB, and is still the way to use Sheetfed with tools that the caller manages.
- Sheetfed's releases now carry other projects' security fixes. A fix in Node, Java or FOP needs a new Sheetfed release, whose only change may be the lock file.
- Sheetfed redistributes other projects' software, so each distribution must include their licences and notices, and the inventory must name them.
- A user can still replace any part, by giving their own tools file or browser.
- HTML jobs still need a browser that the user installs. If Chromium is added later, it is another part in the lock file and the inventory.
- Linux needs `libatomic1`, which minimal container images do not have, for Node.
- Tests on Windows are new, and may find problems that are not about paths.
