# Developing Sheetfed

Sheetfed runs directly from source; there is no build step. `make help` lists shortcuts for testing, packaging and releasing. For releases, see [packaging and releasing](releasing.md).

## Test

The tests need:

- the locked development dependencies: `npm ci --ignore-scripts`. Ajv and ajv-formats test the authoring schemas; they are not runtime dependencies.
- Poppler (`pdftotext`, `pdftoppm`, `pdfinfo` and `pdffonts`) on the `PATH`.
- a browser in `BROWSER`.
- the DocBook tools and their fonts in a tools file, `FOP_TOOLS`. The tests use this name; the command line and the distributions' launchers use `SHEETFED_TOOLS`.
- veraPDF Greenfield 1.28.2's application jar in `VERAPDF_JAR` for the PDF/A integration test. Without it that test is skipped; the CI test image installs a pinned copy and runs the test.

Tool paths come from those settings, so the tests can run on other platforms with other tools.

```sh
# Run the source tests with an explicitly supplied browser and DocBook tools.
BROWSER=/usr/bin/chromium FOP_TOOLS=ci/tools.json VERAPDF_JAR=/path/to/greenfield-apps-1.28.2.jar npm test
```

Run the tests on each browser you support, because these are different programs:

- `chromium --headless` is the full browser without a visible window ("new" headless mode).
- `chromium-headless-shell`, or `chrome-headless-shell` from Google, is the smaller "old" headless mode. It has been [separate from Chrome since version 132](https://developer.chrome.com/blog/removing-headless-old-from-chrome).

The tests cover the command, library, content check, page layout and DocBook publishing. The layout tests read the finished PDFs and look for missing, repeated, hidden or overlapping text. They also include deliberate mistakes to check that these problems can be found. pdf-lib and Ghostscript are not in the automated tests and were only checked by hand.

The [full NIST SP 800-53 catalog fixture](../test/fixtures/nist-sp800-53/README.md) provides a separate large-document render test, including assessment procedures. Its unchanged upstream XML and licence are pinned by commit and SHA-256, so the test runs offline. Run it explicitly with:

```sh
# Render the complete NIST catalog once with a 2048 MiB Java heap and report its size, time and available memory metrics.
FOP_TOOLS=ci/tools.json npm run test:catalog
```

This test has a twelve-minute outer timeout and checks source-to-DocBook coverage before publishing, then every control heading in the finished PDF. It runs once in `ci/test.sh`, before the browser suites, rather than in `npm test` or the pre-commit browser passes. It needs no browser. The 2048 MiB setting limits Java heap; it does not limit total process/container memory or establish the memory required by an SSP. See the fixture's README for attribution, reproduction and the exact rendering scope.

## Before each commit

Test locally. GitHub tests pull requests to `main` and release tags; distribution checks also run on `wip/*` pushes, and manual workflows can run rehearsals. Ordinary pushes to `development` do not run those checks.

A pre-commit hook in `.githooks` runs every test on each browser, using exactly the files being committed, and stops the commit if any fail. Turn it on once in each clone:

```sh
# Enable staged-file checks and select the browsers and DocBook tools for this clone.
git config core.hooksPath .githooks
git config sheetfed.browsers "/usr/bin/chromium /path/to/chromium-headless-shell"
git config sheetfed.tools ci/tools.json
```

It is skipped for commits that only change documentation, and on `wip/*` branches. To skip it once, use `git commit --no-verify`.

## Watermark artwork

The five Sheetfed preset PNGs are checked into `src/docbook/watermarks` so the runtime needs no image generator or installed font for them. Regenerate them with Python, Pillow and the Liberation Sans Regular face from the DocBook tools.

```sh
# Rebuild the PNGs from the preset labels in the job schema.
python3 ci/watermarks.py /usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf
```

## Package

`npm run pack` makes the npm package, `dist/sheetfed-<version>.tgz`, of `src/`, `schema/`, `LICENSE`, `README.md` and `package.json`, plus the changelog when present. It is about 0.1 MB. To test it as a user would install it:

```sh
# Install the locally packed CLI and run its command-line tests.
npm install --prefix /tmp/sheetfed-installed --offline dist/sheetfed-*.tgz
SHEETFED=/tmp/sheetfed-installed/node_modules/.bin/sheetfed BROWSER=/usr/bin/chromium-headless-shell FOP_TOOLS=ci/tools.json node --test test/cli.test.js
```

Sheetfed was built as a 117 MB Node binary before. That binary is not built for now; see [decision 0031](decisions/0031-release-an-npm-package.md). The self-contained Linux and Windows distributions are described in [packaging and releasing](releasing.md#make-the-self-contained-distributions).

## Check on a known system

GitHub tests the source and the installed package on both browsers. Docker is used only in development, to give these tests a known Debian system. Sheetfed [does not support running in containers](decisions/0015-no-container-support.md). To run the same checks locally:

```sh
# Build and run the isolated development test environment.
docker build -f ci/Dockerfile -t sheetfed-ci .
docker run --rm --init --network=none --shm-size=1g --cap-drop=ALL \
  --security-opt=no-new-privileges --security-opt=seccomp=unconfined \
  --security-opt=apparmor=unconfined sheetfed-ci
```

The two `unconfined` options let Chromium start its own sandbox. They are for testing only; see [decision 0012](decisions/0012-build-release-and-update.md).
