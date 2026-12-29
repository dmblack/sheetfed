/**
 * @file Exercises release assembly and archive identity with tiny real tar/ZIP fixtures on the Linux build host.
 * @example node --test ci/release/check-fixtures.js
 * Kept outside the publisher suite because release tooling needs Git, GNU tar, zip and unzip, not a browser.
 */
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { test } from 'node:test'
import { releaseContext, rehearsalChangelog } from './context.js'
import { checkDistributionHashes, createDistributionManifest, verifyDistributions } from './distributions.js'

const VERSION = '2026.12.7-rc.1'
const COMMIT = 'a'.repeat(40)
const ASSEMBLER = resolve(import.meta.dirname, 'package.js')
const BUILD_INFO = resolve(import.meta.dirname, 'build-info.js')

/** Returns SHA-256 for fixture bytes or a file's contents supplied by the caller. */
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex')

/** Writes a fixture file, creating its parent directories. */
function write(file, bytes) {
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, bytes)
}

/** Makes one real platform archive with matching embedded/external inventories and optional changed app bytes. */
function bundle(fixture, platform, changed = false) {
  const name = `sheetfed-${fixture.version}-${platform}`
  const parent = join(fixture.root, platform)
  const root = join(parent, name)
  rmSync(parent, { recursive: true, force: true })
  const files = new Map([...fixture.files].map(([path, bytes]) => [`app/${path}`, bytes]))
  files.set('bin/sheetfed', '#!/bin/sh\n# Fixture launcher.\n')
  if (changed) files.set('app/src/cli.js', '// Different application bytes.\n')
  for (const [path, bytes] of files) write(join(root, path), bytes)
  const inventory = `${JSON.stringify({
    bomFormat: 'CycloneDX', specVersion: '1.6',
    metadata: { component: { version: fixture.version, properties: [{ name: 'sheetfed:platform', value: platform }] } },
    components: [{ type: 'application', components: [...files].map(([name, bytes]) => ({
      type: 'file', name, hashes: [{ alg: 'SHA-256', content: digest(bytes) }]
    })) }]
  })}\n`
  write(join(root, 'inventory.json'), inventory)
  write(join(fixture.bundles, `${name}.cdx.json`), inventory)

  repack(fixture, platform)
}

/** Rebuilds one archive after a fixture changes its unpacked files or inventory. */
function repack(fixture, platform) {
  const name = `sheetfed-${fixture.version}-${platform}`
  const parent = join(fixture.root, platform)
  const archive = join(fixture.bundles, `${name}${platform === 'linux-x64' ? '.tar.gz' : '.zip'}`)
  rmSync(archive, { force: true })
  if (platform === 'linux-x64') execFileSync('tar', ['-czf', archive, '-C', parent, name])
  else execFileSync('zip', ['-qr', archive, name], { cwd: parent })
}

/**
 * Creates an isolated npm tarball and both distributions, with optional versioned package notes.
 * @param {import('node:test').TestContext} t Owns cleanup after the test.
 * @param {object} [options] Application identity and notes for this fixture.
 * @param {string} [options.version] Required package/distribution version.
 * @param {string} [options.notes] Complete changelog to include in the tested npm package.
 * @returns {object} Fixture paths, version and original package files.
 */
function fixture(t, { version = VERSION, notes } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'sheetfed-release-test-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const files = new Map([
    ['package.json', `${JSON.stringify({ name: 'sheetfed', version, type: 'module' })}\n`],
    ['src/cli.js', '// Fixture application.\n']
  ])
  if (notes !== undefined) files.set('CHANGELOG.md', notes)
  const packageFile = join(root, `sheetfed-${version}.tgz`)
  for (const [path, bytes] of files) write(join(root, 'package', path), bytes)
  execFileSync('tar', ['-czf', packageFile, '-C', root, 'package'])
  const result = { root, version, files, packageFile, bundles: join(root, 'bundles') }
  mkdirSync(result.bundles)
  bundle(result, 'linux-x64')
  bundle(result, 'win-x64')
  return result
}

/** Updates a fixture manifest deliberately, allowing tests to model self-consistent but incorrect metadata. */
function changeManifest(f, change) {
  const path = join(f.bundles, 'distributions.json')
  const manifest = JSON.parse(readFileSync(path))
  change(manifest)
  writeFileSync(path, JSON.stringify(manifest))
}

/**
 * Builds a complete context-aware workflow fixture with independently recorded package and checkout notes.
 * @param {import('node:test').TestContext} t Owns all temporary fixture state.
 * @param {object} [options] Workflow event and optional tested-note alteration.
 * @param {'rehearsal'|'release'} [options.kind] Selects a branch dispatch or a tag push.
 * @param {function(string): string} [options.changeNotes] Alters tested notes before packaging, retaining the canonical source.
 * @returns {object} Fixture, canonical event environment, context and assembly command arguments.
 */
function workflowFixture(t, { kind = 'rehearsal', changeNotes } = {}) {
  const env = {
    SHEETFED_REHEARSAL: String(kind === 'rehearsal'),
    GITHUB_EVENT_NAME: kind === 'rehearsal' ? 'workflow_dispatch' : 'push',
    GITHUB_REF: kind === 'rehearsal' ? 'refs/heads/development' : `refs/tags/${VERSION}`,
    GITHUB_SHA: COMMIT, GITHUB_REPOSITORY: 'dmblack/sheetfed', GITHUB_RUN_ID: '123', GITHUB_RUN_ATTEMPT: '2'
  }
  const { version } = releaseContext(env)
  const f = fixture(t, { version })
  /** The command observes a real checkout identity without changing the project's own Git repository. */
  execFileSync('git', ['init', '-q', f.root])
  execFileSync('git', ['-C', f.root, '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid',
    'commit', '--allow-empty', '-qm', 'Fixture'])
  env.GITHUB_SHA = execFileSync('git', ['-C', f.root, 'rev-parse', 'HEAD']).toString().trim()
  const context = releaseContext(env)
  const canonicalNotes = kind === 'rehearsal' ? rehearsalChangelog(context)
    : `# Changelog\n\n## ${version} (2026-12-07)\n\nFixture release.\n\n## 2026.12.6\n\nEarlier release notes.\n`
  const notes = changeNotes ? changeNotes(canonicalNotes) : canonicalNotes
  /** Repack both platforms after adding the same notes to the exact tested application. */
  f.files.set('CHANGELOG.md', notes)
  write(join(f.root, 'package', 'CHANGELOG.md'), notes)
  execFileSync('tar', ['-czf', f.packageFile, '-C', f.root, 'package'])
  bundle(f, 'linux-x64')
  bundle(f, 'win-x64')
  createDistributionManifest(f.packageFile, f.bundles, context.commit, version)
  const dist = join(f.root, 'tested-package')
  write(join(dist, `sheetfed-${version}.tgz`), readFileSync(f.packageFile))
  write(join(dist, 'CHANGELOG.md'), notes)
  write(join(dist, 'release-context.json'), JSON.stringify(context))
  /** A rehearsal deliberately has different checkout notes, proving assembly uses its tested temporary notes. */
  write(join(f.root, 'CHANGELOG.md'), kind === 'rehearsal' ? '# Changelog\n\nUnreleased source changes.\n' : canonicalNotes)
  write(join(dist, 'test.log'), `${digest(readFileSync(f.packageFile))}  dist/sheetfed-${version}.tgz\n`)
  const packages = ['chromium', 'chromium-headless-shell', 'default-jre-headless', 'libsaxonhe-java', 'jing', 'fop',
    'docbook-xsl-ns', 'docbook5-xml', 'fonts-liberation', 'fonts-dejavu-core', 'fonts-dejavu-extra', 'fonts-freefont-ttf', 'poppler-utils']
  write(join(dist, 'build-info.json'), JSON.stringify({ node: '26.13.0', npm: '11.0.0', java: 'Fixture Java',
    testedWith: { ...Object.fromEntries(packages.map((name) => [name, '1.0'])), veraPDF: '1.28.2' } }))
  const args = [ASSEMBLER, version, dist, join(dist, 'build-info.json'), join(dist, 'test.log'), f.bundles,
    join(dist, 'release-context.json')]
  return { ...f, env, context, dist, notes, args }
}

/**
 * Runs the actual assembler with a private checkout and its canonical GitHub event metadata.
 * @param {object} f Complete context-aware fixture.
 * @returns {import('node:child_process').SpawnSyncReturns<string>} Captured command result.
 */
function assemble(f) {
  return spawnSync(process.execPath, f.args, { cwd: f.root, encoding: 'utf8', env: { ...process.env, ...f.env } })
}

/** Establishes the successful identity path across tar, ZIP, external inventories and npm bytes. */
test('both distributions must contain the exact tested npm application and complete inventories', (t) => {
  const f = fixture(t)
  const manifest = createDistributionManifest(f.packageFile, f.bundles, COMMIT, VERSION)
  assert.equal(manifest.platforms.length, 2)
  assert.equal(manifest.package.sha256, digest(readFileSync(f.packageFile)))
  assert.deepEqual(verifyDistributions(f.packageFile, f.bundles, COMMIT, VERSION), manifest)
})

/** Requires both platform deliverables before emitting any identity manifest. */
test('a missing Windows package stops manifest creation', (t) => {
  const f = fixture(t)
  rmSync(join(f.bundles, `sheetfed-${VERSION}-win-x64.zip`))
  assert.throws(() => createDistributionManifest(f.packageFile, f.bundles, COMMIT, VERSION), /Missing or unexpected/)
  assert.equal(existsSync(join(f.bundles, 'distributions.json')), false)
})

/** Refuses mixed identities, stale outputs and corrupted downloads before any archive extraction. */
test('download checks refuse another commit, version, npm hash, stale file or changed artifact', (t) => {
  const f = fixture(t)
  createDistributionManifest(f.packageFile, f.bundles, COMMIT, VERSION)
  assert.throws(() => checkDistributionHashes(f.bundles, { commit: 'b'.repeat(40) }), /another commit/)
  assert.throws(() => checkDistributionHashes(f.bundles, { version: '2026.12.8' }), /wrong version/)
  assert.throws(() => checkDistributionHashes(f.bundles, { packageHash: 'b'.repeat(64) }), /another npm/)
  write(join(f.bundles, 'stale.zip'), 'stale')
  assert.throws(() => checkDistributionHashes(f.bundles), /Missing or unexpected/)
  rmSync(join(f.bundles, 'stale.zip'))
  const inventory = join(f.bundles, `sheetfed-${VERSION}-win-x64.cdx.json`)
  const original = readFileSync(inventory)
  writeFileSync(inventory, '{}')
  assert.throws(() => checkDistributionHashes(f.bundles), /hash differs/)
  writeFileSync(inventory, original)
  writeFileSync(join(f.bundles, `sheetfed-${VERSION}-linux-x64.tar.gz`), 'changed archive')
  assert.throws(() => checkDistributionHashes(f.bundles), /hash differs/)
})

/** Checks application identity independently of a bundle's self-consistent hashes and inventory. */
test('agreeing outer hashes and inventories cannot substitute different application bytes', (t) => {
  const f = fixture(t)
  createDistributionManifest(f.packageFile, f.bundles, COMMIT, VERSION)
  bundle(f, 'win-x64', true)
  changeManifest(f, (manifest) => {
    for (const kind of ['archive', 'inventory']) {
      const file = manifest.platforms[1][kind]
      file.sha256 = digest(readFileSync(join(f.bundles, file.name)))
    }
  })
  assert.doesNotThrow(() => checkDistributionHashes(f.bundles))
  assert.throws(() => verifyDistributions(f.packageFile, f.bundles, COMMIT, VERSION), /application differs/)
})

/** Requires inventory identity inside and outside the archive, even when outer metadata was updated. */
test('an external inventory changed to agree with its outer hash must still match the embedded inventory', (t) => {
  const f = fixture(t)
  createDistributionManifest(f.packageFile, f.bundles, COMMIT, VERSION)
  const path = join(f.bundles, `sheetfed-${VERSION}-linux-x64.cdx.json`)
  const inventory = JSON.parse(readFileSync(path))
  inventory.components[0].components.pop()
  writeFileSync(path, JSON.stringify(inventory))
  changeManifest(f, (manifest) => { manifest.platforms[0].inventory.sha256 = digest(readFileSync(path)) })
  assert.throws(() => verifyDistributions(f.packageFile, f.bundles, COMMIT, VERSION), /inventories differ/)
})

/** Matching inventories must account for every actual archive file. */
test('matching inventories that omit an archive file cannot establish a complete distribution', (t) => {
  const f = fixture(t)
  const name = `sheetfed-${VERSION}-linux-x64`
  const inventoryPath = join(f.bundles, `${name}.cdx.json`)
  const inventory = JSON.parse(readFileSync(inventoryPath))
  inventory.components[0].components.pop()
  const bytes = JSON.stringify(inventory)
  writeFileSync(inventoryPath, bytes)
  writeFileSync(join(f.root, 'linux-x64', name, 'inventory.json'), bytes)
  repack(f, 'linux-x64')
  assert.throws(() => createDistributionManifest(f.packageFile, f.bundles, COMMIT, VERSION), /contents do not match/)
})

/** Refuses archive links during listing, before their targets can be followed during extraction. */
test('an archive containing a symbolic link is refused before extraction', (t) => {
  const f = fixture(t)
  symlinkSync('/tmp', join(f.root, 'linux-x64', `sheetfed-${VERSION}-linux-x64`, 'linked'))
  repack(f, 'linux-x64')
  assert.throws(() => createDistributionManifest(f.packageFile, f.bundles, COMMIT, VERSION), /link or special file/)
})

/** Runs the actual assembly command and checks its deliverables, checksums and refusal behaviour. */
test('assembly includes all deliverables and checksums, and creates no release when a platform is missing', (t) => {
  const f = fixture(t)
  // A private Git repository gives the command a real checkout identity without changing the working project.
  execFileSync('git', ['init', '-q', f.root])
  execFileSync('git', ['-C', f.root, '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid',
    'commit', '--allow-empty', '-qm', 'Fixture'])
  const commit = execFileSync('git', ['-C', f.root, 'rev-parse', 'HEAD']).toString().trim()
  createDistributionManifest(f.packageFile, f.bundles, commit, VERSION)
  write(join(f.root, 'CHANGELOG.md'), `# Changelog\n\n## ${VERSION} (2026-12-07)\n\nFixture release.\n`)
  write(join(f.root, 'test.log'), `${digest(readFileSync(f.packageFile))}  dist/sheetfed-${VERSION}.tgz\n`)
  const packages = ['chromium', 'chromium-headless-shell', 'default-jre-headless', 'libsaxonhe-java', 'jing', 'fop',
    'docbook-xsl-ns', 'docbook5-xml', 'fonts-liberation', 'fonts-dejavu-core', 'fonts-dejavu-extra', 'fonts-freefont-ttf', 'poppler-utils']
  write(join(f.root, 'build-info.json'), JSON.stringify({ node: '26.13.0', npm: '11.0.0', java: 'Fixture Java',
    testedWith: { ...Object.fromEntries(packages.map((name) => [name, '1.0'])), veraPDF: '1.28.2' } }))
  const args = [ASSEMBLER, VERSION, f.root, 'build-info.json', 'test.log', f.bundles]
  const result = spawnSync(process.execPath, args, { cwd: f.root, encoding: 'utf8' })
  assert.equal(result.status, 0, result.stderr)
  const release = join(f.root, 'release')
  execFileSync('sha256sum', ['--check', '--strict', 'SHA256SUMS'], { cwd: release })
  const manifest = JSON.parse(readFileSync(join(release, 'manifest.json')))
  assert.equal(manifest.commit, commit)
  assert.equal(manifest.testedWith.veraPDF, '1.28.2')
  const sbom = JSON.parse(readFileSync(join(release, 'sbom.cdx.json')))
  const validator = sbom.components.find(({ name }) => name === 'veraPDF')
  assert.equal(validator?.version, manifest.testedWith.veraPDF)
  assert.equal(validator.scope, 'optional')
  assert.ok(validator.properties.some(({ name, value }) => name === 'sheetfed:included' && value === 'false'))
  assert.ok(sbom.dependencies.find(({ ref }) => ref === sbom.metadata.component['bom-ref']).dependsOn.includes(validator['bom-ref']))
  for (const platform of ['linux-x64', 'win-x64']) {
    assert.ok(manifest.files.some(({ name }) => name === `sheetfed-${VERSION}-${platform}.cdx.json`))
  }
  assert.ok(existsSync(join(release, `sheetfed-${VERSION}.tgz`)))
  assert.ok(existsSync(join(release, `sheetfed-${VERSION}-linux-x64.tar.gz`)))
  assert.ok(existsSync(join(release, `sheetfed-${VERSION}-win-x64.zip`)))
  rmSync(release, { recursive: true })
  rmSync(join(f.bundles, `sheetfed-${VERSION}-win-x64.zip`))
  const refused = spawnSync(process.execPath, args, { cwd: f.root, encoding: 'utf8' })
  assert.notEqual(refused.status, 0)
  assert.match(refused.stderr, /Missing or unexpected/)
  assert.equal(existsSync(release), false)
})

/** Assembly must refuse missing or invalid validator versions instead of releasing incomplete evidence. */
test('assembly requires the tested veraPDF version', (t) => {
  const f = workflowFixture(t)
  const file = join(f.dist, 'build-info.json')
  const info = JSON.parse(readFileSync(file))
  for (const version of [undefined, '', 'unknown', '1.28.2 extra']) {
    info.testedWith.veraPDF = version
    writeFileSync(file, JSON.stringify(info))
    const result = assemble(f)
    assert.notEqual(result.status, 0)
    assert.match(result.stderr, /must record the tested veraPDF version/)
    assert.equal(existsSync(join(f.root, 'release')), false)
  }
})

/** Build metadata must query the selected JAR and fail on missing or unrecognizable validator output. */
test('build metadata records the version reported by the configured veraPDF JAR', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'sheetfed-build-info-test-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const bin = join(root, 'bin')
  mkdirSync(bin)
  /** Supply deterministic external tool responses while recording the exact JAR passed to Java. */
  for (const [name, script] of Object.entries({
    npm: 'printf "11.0.0\\n"',
    'dpkg-query': 'printf "1.0\\n"',
    java: 'if [ "$1" = -version ]; then printf "Fixture Java\\n" >&2; else printf "%s\\n" "$@" > "$SHEETFED_PROBE_ARGUMENTS"; printf "%s\\n" "$SHEETFED_PROBE_OUTPUT"; fi'
  })) {
    const executable = join(bin, name)
    writeFileSync(executable, `#!/bin/sh\n${script}\n`)
    chmodSync(executable, 0o755)
  }
  const jar = join(root, 'configured validator.jar')
  const argumentsFile = join(root, 'arguments')
  const env = { ...process.env, PATH: `${bin}:${process.env.PATH}`, VERAPDF_JAR: jar,
    SHEETFED_PROBE_ARGUMENTS: argumentsFile, SHEETFED_PROBE_OUTPUT: 'veraPDF 9.8.7' }
  /** Execute the production metadata command with the fixture's selected environment. */
  const runInfo = (vars) => spawnSync(process.execPath, [BUILD_INFO], { cwd: root, encoding: 'utf8', env: vars })
  const success = runInfo(env)
  assert.equal(success.status, 0, success.stderr)
  assert.equal(JSON.parse(success.stdout).testedWith.veraPDF, '9.8.7')
  assert.ok(readFileSync(argumentsFile, 'utf8').split('\n').includes(jar))
  const missing = runInfo({ ...env, VERAPDF_JAR: '' })
  assert.notEqual(missing.status, 0)
  assert.match(missing.stderr, /VERAPDF_JAR must identify/)
  const malformed = runInfo({ ...env, SHEETFED_PROBE_OUTPUT: 'unknown validator' })
  assert.notEqual(malformed.status, 0)
  assert.match(malformed.stderr, /did not report a recognizable version/)
})

/** Rehearsal assembly binds temporary tested notes, real archives and canonical run identity into the final manifest. */
test('rehearsal assembly preserves the tested package and records its canonical workflow context', (t) => {
  const f = workflowFixture(t)
  const result = assemble(f)
  assert.equal(result.status, 0, result.stderr)
  const output = join(f.root, 'release')
  const manifest = JSON.parse(readFileSync(join(output, 'manifest.json')))
  assert.deepEqual(manifest.release, f.context)
  assert.ok(readFileSync(join(output, `sheetfed-${f.version}.tgz`)).equals(readFileSync(f.packageFile)))
  const notes = readFileSync(join(output, 'CHANGELOG.md'), 'utf8')
  assert.match(notes, /^# Sheetfed 0\.0\.0-rehearsal\.123\.2\n/)
  assert.ok(notes.includes(f.context.runUrl))
  assert.ok(notes.includes('These artifacts are for verification only.'))
  assert.ok(!notes.includes('Unreleased source changes.'))
  execFileSync('sha256sum', ['--check', '--strict', 'SHA256SUMS'], { cwd: output })
})

/** Even plausible context fields cannot replace the event metadata that GitHub supplied to this assembly run. */
test('assembly refuses forged or incomplete context before creating release output', (t) => {
  const f = workflowFixture(t)
  const variants = [
    { ...f.context, runId: '999' }, { ...f.context, kind: 'release' },
    { ...f.context, version: VERSION }, { ...f.context, commit: 'b'.repeat(40) }, null
  ]
  for (const context of variants) {
    write(join(f.dist, 'release-context.json'), JSON.stringify(context))
    const result = assemble(f)
    assert.notEqual(result.status, 0)
    assert.match(result.stderr, /Release context does not match/)
    assert.equal(existsSync(join(f.root, 'release')), false)
  }
})

/** Independently downloaded notes must match the changelog inside the npm archive that passed testing. */
test('assembly refuses notes changed after package testing without creating release output', (t) => {
  const f = workflowFixture(t)
  write(join(f.dist, 'CHANGELOG.md'), `${f.notes}\nChanged after testing.\n`)
  const result = assemble(f)
  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /Tested release notes differ from the npm package/)
  assert.equal(existsSync(join(f.root, 'release')), false)
})

/** A matching package and downloaded notes still cannot substitute noncanonical rehearsal text. */
test('assembly refuses altered rehearsal notes even when package and distribution inventories agree', (t) => {
  const f = workflowFixture(t, { changeNotes: (notes) => `${notes}\nInvented rehearsal claim.\n` })
  const result = assemble(f)
  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /Rehearsal notes do not match the current workflow run/)
  assert.equal(existsSync(join(f.root, 'release')), false)
})

/** Real release assembly extracts only its tested section and binds the complete notes to the source checkout. */
test('release assembly requires the exact checkout changelog and extracts the requested tested section', (t) => {
  const f = workflowFixture(t, { kind: 'release' })
  const result = assemble(f)
  assert.equal(result.status, 0, result.stderr)
  const output = join(f.root, 'release')
  assert.equal(readFileSync(join(output, 'CHANGELOG.md'), 'utf8'), `# Sheetfed ${VERSION}\n\nFixture release.\n`)
  assert.deepEqual(JSON.parse(readFileSync(join(output, 'manifest.json'))).release, f.context)
  rmSync(output, { recursive: true })
  write(join(f.root, 'CHANGELOG.md'), `${f.notes}\nCheckout was changed.\n`)
  const refused = assemble(f)
  assert.notEqual(refused.status, 0)
  assert.match(refused.stderr, /Release notes differ from the checkout changelog/)
  assert.equal(existsSync(output), false)
})
