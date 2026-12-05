# Shortcuts for developing and releasing Sheetfed. See docs/releasing.md.
CHROMIUM ?= /usr/bin/chromium
TOOLS ?= ci/tools.json

.PHONY: help test check pack distributions changelog release tag

help:
	@echo 'make test       Run every test with CHROMIUM ($(CHROMIUM)) and the DocBook tools in TOOLS ($(TOOLS))'
	@echo 'make check      Run every test as the release does: the source, then the package, with both browsers'
	@echo 'make pack       Make the npm package in dist/'
	@echo 'make distributions  Make the package and the self-contained Linux and Windows distributions in dist/'
	@echo 'make changelog  Show what the next release would add to CHANGELOG.md (VERSION= or FINAL=1 to choose)'
	@echo 'make release    On development: add the release to CHANGELOG.md and commit it (VERSION= or FINAL=1)'
	@echo 'make tag        On main, after merging: tag the release and, after asking, push the tag'

test:
	BROWSER='$(CHROMIUM)' FOP_TOOLS='$(TOOLS)' node --test --test-timeout=30000

check:
	sh ci/test.sh

pack:
	sh ci/pack.sh

distributions:
	package="$$(sh ci/pack.sh)" && node ci/distribution/build.js linux-x64 "$$package" && node ci/distribution/build.js win-x64 "$$package"

changelog:
	@node ci/release/changelog.js section "$${VERSION:-$$(node ci/release/changelog.js next $${FINAL:+--final})}"

release:
	@sh ci/release/release.sh prepare $(VERSION)

tag:
	@sh ci/release/release.sh tag
