/**
 * @file Binds both distribution archives to the tested npm package and source commit.
 * @example node ci/release/distributions.js create package.tgz bundles [expected-version]
 * @example node ci/release/distributions.js check bundles
 */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { lstatSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

/** Exact platform deliverables; callers cannot add platforms by supplying arbitrary manifest paths. */
const PLATFORMS = [['linux-x64', '.tar.gz'], ['win-x64', '.zip']]
const MANIFEST = 'distributions.json'

/**
 * Hashes a file's actual bytes.
 * @param {string} file Path to a regular file.
 * @returns {string} Lower-case SHA-256.
 */
function hash(file) {
  return createHash('sha256').update(readFileSync(file)).digest('hex')
}

/**
 * Runs an archive tool without a shell, with bounded diagnostic output.
 * @param {string} command Executable name.
 * @param {string[]} args Arguments passed literally.
 * @returns {string} UTF-8 standard output.
 */
function run(command, args) {
  return execFileSync(command, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).replace(/\r\n/g, '\n')
}

/**
 * Lists regular files below a private extraction directory and hashes each one.
 * @param {string} folder Directory to inspect.
 * @param {string} [prefix] Relative path accumulated during recursion.
 * @returns {Map<string, string>} Relative file names and hashes.
 */
function fileHashes(folder, prefix = '') {
  const found = new Map()
  for (const name of readdirSync(folder).sort()) {
    const file = join(folder, name)
    const relative = prefix ? `${prefix}/${name}` : name
    const stat = lstatSync(file)
    assert.ok(!stat.isSymbolicLink(), `Archive contains a link: ${relative}`)
    if (stat.isDirectory()) {
      for (const entry of fileHashes(file, relative)) found.set(...entry)
    } else {
      assert.ok(stat.isFile(), `Archive contains a special file: ${relative}`)
      found.set(relative, hash(file))
    }
  }
  return found
}

/**
 * Inspects archive paths and types before extracting them into a new private folder.
 * @param {string} archive Tar/gzip or ZIP archive made by the distribution builder.
 * @param {string} root Required single top-level directory.
 * @param {function(string): any} inspect Reads the unpacked root synchronously.
 * @returns {any} Inspection result, after removing the temporary extraction.
 */
function withArchive(archive, root, inspect) {
  const file = resolve(archive)
  const zip = file.endsWith('.zip')
  const names = run(zip ? 'unzip' : 'tar', zip ? ['-Z1', file] : ['-tzf', file]).trimEnd().split('\n')
  const paths = names.map((name) => name.replace(/\/$/, ''))
  assert.equal(new Set(paths).size, paths.length, `${basename(file)} contains duplicate paths.`)
  for (const path of paths) {
    assert.ok((path === root || path.startsWith(`${root}/`)) && !/[\\\p{Cc}]/u.test(path)
      && path.split('/').every((part) => part && part !== '.' && part !== '..'), `Unsafe archive path: ${path}`)
  }
  const listing = run(zip ? 'unzip' : 'tar', zip ? ['-Z', '-l', file] : ['-tvzf', file]).trimEnd().split('\n')
  const types = zip ? listing.filter((line) => /^[dlhspbc?-][rwxstST?-]{9}\s/.test(line)) : listing
  assert.equal(types.length, names.length, `Cannot check every archive entry in ${basename(file)}.`)
  assert.ok(types.every((line) => /^[-d]/.test(line)), `${basename(file)} contains a link or special file.`)
  const folder = mkdtempSync(join(tmpdir(), 'sheetfed-archive-check-'))
  try {
    if (zip) run('unzip', ['-q', file, '-d', folder])
    else run('tar', ['-xzf', file, '--no-same-owner', '--no-same-permissions', '-C', folder])
    return inspect(join(folder, root))
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
}

/**
 * Reads the npm version and the exact file hashes that must appear in each distribution's app folder.
 * @param {string} file Tested npm package archive.
 * @returns {{version: string, files: Map<string, string>}} Tested application identity.
 */
function packageIdentity(file) {
  return withArchive(file, 'package', (folder) => ({
    version: JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8')).version,
    files: fileHashes(folder)
  }))
}

/**
 * Derives the four required distribution filenames from a checked version.
 * @param {string} version npm-compatible package version.
 * @returns {object[]} Platform names and archive/inventory names.
 */
function expectedFiles(version) {
  assert.match(version ?? '', /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(-[0-9A-Za-z-]+(\.[0-9A-Za-z-]+)*)?$/, 'Invalid distribution version.')
  return PLATFORMS.map(([platform, extension]) => ({
    platform, archive: `sheetfed-${version}-${platform}${extension}`, inventory: `sheetfed-${version}-${platform}.cdx.json`
  }))
}

/**
 * Rejects missing, stale or unexpected bundle files before a release directory is created.
 * @param {string} folder Bundle directory.
 * @param {string[]} expected Exact filenames that may be present.
 * @returns {void}
 */
function checkFiles(folder, expected) {
  assert.deepEqual(readdirSync(folder).sort(), [...expected].sort(), 'Missing or unexpected distribution files.')
  for (const name of expected) assert.ok(lstatSync(join(folder, name)).isFile(), `Not a regular distribution file: ${name}`)
}

/**
 * Checks actual archive contents against its external and embedded inventory, then the tested application.
 * @param {string} folder Bundle directory.
 * @param {object} item Expected platform filenames.
 * @param {{version: string, files: Map<string, string>}} app Tested npm identity.
 * @returns {void}
 */
function checkContents(folder, item, app) {
  const bytes = readFileSync(join(folder, item.inventory))
  const inventory = JSON.parse(bytes)
  assert.equal(inventory.bomFormat, 'CycloneDX', 'Distribution inventory is not CycloneDX.')
  assert.equal(inventory.specVersion, '1.6', 'Unsupported distribution inventory version.')
  assert.equal(inventory.metadata?.component?.version, app.version, 'Distribution inventory has the wrong version.')
  assert.equal(inventory.metadata?.component?.properties?.find(({ name }) => name === 'sheetfed:platform')?.value,
    item.platform, 'Distribution inventory has the wrong platform.')
  const listed = new Map()
  /** Collects every file component while refusing duplicate names and missing SHA-256 values. */
  function collect(components) {
    for (const component of components ?? []) {
      if (component.type === 'file') {
        const sha256 = component.hashes?.find(({ alg }) => alg === 'SHA-256')?.content
        assert.match(sha256 ?? '', /^[0-9a-f]{64}$/, `Missing inventory hash: ${component.name}`)
        assert.ok(!listed.has(component.name), `Duplicate inventory file: ${component.name}`)
        listed.set(component.name, sha256)
      }
      collect(component.components)
    }
  }
  collect(inventory.components)
  withArchive(join(folder, item.archive), `sheetfed-${app.version}-${item.platform}`, (root) => {
    assert.ok(readFileSync(join(root, 'inventory.json')).equals(bytes), 'Embedded and external inventories differ.')
    const actual = fileHashes(root)
    actual.delete('inventory.json')
    assert.deepEqual([...actual].sort(), [...listed].sort(), 'Archive contents do not match the distribution inventory.')
    const application = new Map([...actual].filter(([path]) => path.startsWith('app/')).map(([path, digest]) => [path.slice(4), digest]))
    assert.deepEqual([...application].sort(), [...app.files].sort(), 'Distribution application differs from the tested npm package.')
  })
}

/**
 * Creates a build identity only after inspecting both archives against the tested npm package.
 * @param {string} packageFile Tested npm archive.
 * @param {string} folder Bundle output directory containing exactly four platform files.
 * @param {string} commit Source commit checked out by the build.
 * @param {string} [expectedVersion] Required release version, when called by the release workflow.
 * @returns {object} Recorded build identity, also written to distributions.json.
 */
export function createDistributionManifest(packageFile, folder, commit, expectedVersion) {
  const app = packageIdentity(packageFile)
  if (expectedVersion) assert.equal(app.version, expectedVersion, 'Distributions must use the expected release version.')
  assert.match(commit, /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/, 'Invalid source commit.')
  const items = expectedFiles(app.version)
  checkFiles(folder, items.flatMap(({ archive, inventory }) => [archive, inventory]))
  for (const item of items) checkContents(folder, item, app)
  const manifest = {
    version: app.version, commit,
    package: { name: `sheetfed-${app.version}.tgz`, sha256: hash(packageFile) },
    platforms: items.map(({ platform, archive, inventory }) => ({
      platform, archive: { name: archive, sha256: hash(join(folder, archive)) },
      inventory: { name: inventory, sha256: hash(join(folder, inventory)) }
    }))
  }
  writeFileSync(join(folder, MANIFEST), `${JSON.stringify(manifest, null, 2)}\n`, { flag: 'wx' })
  return manifest
}

/**
 * Verifies a downloaded immutable bundle before either platform extracts or runs it. Uses no archive tools.
 * @param {string} folder Downloaded bundle directory.
 * @param {object} [expected] Independently supplied identity requirements.
 * @param {string} [expected.commit] Required checkout commit.
 * @param {string} [expected.version] Required package version.
 * @param {string} [expected.packageHash] Hash of the separately tested npm archive.
 * @returns {object} Verified bundle identity.
 */
export function checkDistributionHashes(folder, expected = {}) {
  const manifest = JSON.parse(readFileSync(join(folder, MANIFEST), 'utf8'))
  const items = expectedFiles(manifest.version)
  assert.match(manifest.commit ?? '', /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/, 'Invalid distribution source commit.')
  assert.deepEqual(manifest.package?.name, `sheetfed-${manifest.version}.tgz`, 'Wrong distribution package name.')
  assert.match(manifest.package?.sha256 ?? '', /^[0-9a-f]{64}$/, 'Invalid distribution package hash.')
  if (expected.commit) assert.equal(manifest.commit, expected.commit, 'Distributions were built from another commit.')
  if (expected.version) assert.equal(manifest.version, expected.version, 'Distributions have the wrong version.')
  if (expected.packageHash) assert.equal(manifest.package.sha256, expected.packageHash, 'Distributions use another npm package.')
  checkFiles(folder, [...items.flatMap(({ archive, inventory }) => [archive, inventory]), MANIFEST])
  assert.equal(manifest.platforms?.length, items.length, 'Both distribution platforms are required.')
  for (const [index, item] of items.entries()) {
    const recorded = manifest.platforms[index]
    assert.equal(recorded.platform, item.platform, 'Unexpected distribution platform.')
    for (const kind of ['archive', 'inventory']) {
      assert.equal(recorded[kind]?.name, item[kind], 'Unexpected distribution filename.')
      assert.equal(hash(join(folder, item[kind])), recorded[kind].sha256, `Distribution hash differs: ${item[kind]}`)
    }
  }
  return manifest
}

/**
 * Rechecks archive contents at assembly against the separately downloaded, tested npm package.
 * @param {string} packageFile Tested npm package.
 * @param {string} folder Tested bundle directory.
 * @param {string} commit Release checkout commit.
 * @param {string} version Release tag version.
 * @returns {object} Verified distribution identity for the release manifest.
 */
export function verifyDistributions(packageFile, folder, commit, version) {
  const manifest = checkDistributionHashes(folder, { commit, version, packageHash: hash(packageFile) })
  const app = packageIdentity(packageFile)
  assert.equal(app.version, version, 'Tested npm package has the wrong release version.')
  for (const item of expectedFiles(version)) checkContents(folder, item, app)
  return manifest
}

/** Runs create/check from a workflow while imports remain side-effect free for regression tests. */
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [command, first, second, version] = process.argv.slice(2)
  const commit = run('git', ['rev-parse', 'HEAD']).trim()
  if (command === 'create' && first && second) console.log(createDistributionManifest(first, second, commit, version).version)
  else if (command === 'check' && first) checkDistributionHashes(first, { commit })
  else throw new Error('Usage: distributions.js create <package.tgz> <bundles> [version] | check <bundles>')
}
