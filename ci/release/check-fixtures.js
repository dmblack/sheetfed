/**
 * @file Exercises release assembly and archive identity with tiny real tar/ZIP fixtures on the Linux build host.
 * @example node --test ci/release/check-fixtures.js
 * Kept outside the publisher suite because release tooling needs Git, GNU tar, zip and unzip, not a browser.
 */
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { test } from 'node:test'
import { checkDistributionHashes, createDistributionManifest, verifyDistributions } from './distributions.js'

const VERSION = '2026.12.7-rc.1'
const COMMIT = 'a'.repeat(40)
const ASSEMBLER = resolve(import.meta.dirname, 'package.js')

/** Returns SHA-256 for fixture bytes or a file's contents supplied by the caller. */
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex')

/** Writes a fixture file, creating its parent directories. */
function write(file, bytes) {
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, bytes)
}

/** Makes one real platform archive with matching embedded/external inventories and optional changed app bytes. */
function bundle(fixture, platform, changed = false) {
  const name = `sheetfed-${VERSION}-${platform}`
  const parent = join(fixture.root, platform)
  const root = join(parent, name)
  rmSync(parent, { recursive: true, force: true })
  const files = new Map([...fixture.files].map(([path, bytes]) => [`app/${path}`, bytes]))
  files.set('bin/sheetfed', '#!/bin/sh\n# Fixture launcher.\n')
  if (changed) files.set('app/src/cli.js', '// Different application bytes.\n')
  for (const [path, bytes] of files) write(join(root, path), bytes)
  const inventory = `${JSON.stringify({
    bomFormat: 'CycloneDX', specVersion: '1.6',
    metadata: { component: { version: VERSION, properties: [{ name: 'sheetfed:platform', value: platform }] } },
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
  const name = `sheetfed-${VERSION}-${platform}`
  const parent = join(fixture.root, platform)
  const archive = join(fixture.bundles, `${name}${platform === 'linux-x64' ? '.tar.gz' : '.zip'}`)
  rmSync(archive, { force: true })
  if (platform === 'linux-x64') execFileSync('tar', ['-czf', archive, '-C', parent, name])
  else execFileSync('zip', ['-qr', archive, name], { cwd: parent })
}

/** Creates an isolated npm tarball and both distribution fixtures, removed after the test. */
function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'sheetfed-release-test-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const files = new Map([
    ['package.json', `${JSON.stringify({ name: 'sheetfed', version: VERSION, type: 'module' })}\n`],
    ['src/cli.js', '// Fixture application.\n']
  ])
  const packageFile = join(root, `sheetfed-${VERSION}.tgz`)
  for (const [path, bytes] of files) write(join(root, 'package', path), bytes)
  execFileSync('tar', ['-czf', packageFile, '-C', root, 'package'])
  const result = { root, files, packageFile, bundles: join(root, 'bundles') }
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
    testedWith: Object.fromEntries(packages.map((name) => [name, '1.0'])) }))
  const args = [ASSEMBLER, VERSION, f.root, 'build-info.json', 'test.log', f.bundles]
  const result = spawnSync(process.execPath, args, { cwd: f.root, encoding: 'utf8' })
  assert.equal(result.status, 0, result.stderr)
  const release = join(f.root, 'release')
  execFileSync('sha256sum', ['--check', '--strict', 'SHA256SUMS'], { cwd: release })
  const manifest = JSON.parse(readFileSync(join(release, 'manifest.json')))
  assert.equal(manifest.commit, commit)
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
