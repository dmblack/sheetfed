/**
 * @file Creates release/ from the tested npm package and both tested platform distributions.
 * @example node ci/release/package.js VERSION tested-package build-info.json test.log bundles [release-context.json]
 */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { extractSection } from './changelog.js'
import { releaseContext, rehearsalChangelog } from './context.js'
import { verifyDistributions } from './distributions.js'

const [version, dist, infoFile, logFile, bundles, contextFile] = process.argv.slice(2)
assert.match(version ?? '', /^[A-Za-z0-9._-]+$/, 'The version is not valid.')
assert.ok(bundles, 'Release packaging requires tested Linux and Windows distributions.')
const info = JSON.parse(readFileSync(infoFile, 'utf8'))
assert.match(info.testedWith?.veraPDF ?? '', /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/,
  'build-info.json must record the tested veraPDF version.')
const sha256 = (file) => createHash('sha256').update(readFileSync(file)).digest('hex')
const git = (...args) => execFileSync('git', args, { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim()
const writeJson = (name, value) => writeFileSync(join('release', name), `${JSON.stringify(value, null, 2)}\n`)

// ci/test.sh prints the package's hash only after every test has passed.
const name = `sheetfed-${version}.tgz`
const packageHash = sha256(join(dist, name))
const tested = new RegExp(`^([0-9a-f]{64}) {2}dist/${name.replace(/[.]/g, "\\.")}$`, 'm').exec(readFileSync(logFile, 'utf8'))?.[1]
assert.equal(tested, packageHash, 'This is not the package that passed the tests.')
const packaged = JSON.parse(execFileSync('tar', ['-xzOf', join(dist, name), 'package/package.json']).toString())
assert.equal(packaged.version, version, 'The package does not have the release\'s version.')
const commit = git('rev-parse', 'HEAD')

/**
 * Context-aware workflow assembly binds its notes to the tested package and the current GitHub event.
 * Manual five-argument assembly retains the checkout changelog behavior for existing tooling.
 */
let context
let notes
if (contextFile) {
  context = JSON.parse(readFileSync(contextFile, 'utf8'))
  assert.deepEqual(context, releaseContext(), 'Release context does not match the current workflow run.')
  assert.equal(context.version, version, 'Release context has the wrong package version.')
  assert.equal(context.commit, commit, 'Release context has the wrong checkout commit.')
  notes = readFileSync(join(dist, 'CHANGELOG.md'))
  const packagedNotes = execFileSync('tar', ['-xzOf', join(dist, name), 'package/CHANGELOG.md'])
  assert.ok(notes.equals(packagedNotes), 'Tested release notes differ from the npm package changelog.')
  const expectedNotes = context.kind === 'rehearsal'
    ? Buffer.from(rehearsalChangelog(context)) : readFileSync('CHANGELOG.md')
  assert.ok(notes.equals(expectedNotes), context.kind === 'rehearsal'
    ? 'Rehearsal notes do not match the current workflow run.' : 'Release notes differ from the checkout changelog.')
}
/** Extracts only the requested section after the complete tested notes and event identity have been checked. */
const section = notes === undefined ? extractSection(version) : extractSection(version, notes.toString('utf8'))
assert.ok(section !== null, `CHANGELOG.md has no section for ${version}. Run make release first.`)

/** All artifact identities and archive contents are checked before creating any release output. */
const distributions = verifyDistributions(join(dist, name), bundles, commit, version)

mkdirSync('release') // Stops if the folder exists, so old files cannot be included.
copyFileSync(join(dist, name), join('release', name))
for (const file of readdirSync(bundles)) copyFileSync(join(bundles, file), join('release', file))
writeFileSync(join('release', 'CHANGELOG.md'), `# Sheetfed ${version}\n\n${section}\n`)
writeJson('sbom.cdx.json', makeSbom())

const files = readdirSync('release').sort().map((name) => {
  const path = join('release', name)
  return { name, size: readFileSync(path).length, sha256: sha256(path) }
})
writeJson('manifest.json', {
  ...info, version, commit, distributions,
  ...(context === undefined ? {} : { release: context }),
  ...(process.env.SHEETFED_PACKAGE_ARTIFACT_ID && process.env.SHEETFED_DISTRIBUTION_ARTIFACT_ID ? {
    artifacts: { package: process.env.SHEETFED_PACKAGE_ARTIFACT_ID, distributions: process.env.SHEETFED_DISTRIBUTION_ARTIFACT_ID }
  } : {}),
  files
})
const sums = readdirSync('release').sort().map((name) => `${sha256(join('release', name))}  ${name}\n`).join('')
writeFileSync(join('release', 'SHA256SUMS'), sums)
process.stdout.write(sums)

// CycloneDX. Sheetfed's whole surface: the package and every file in it; Node, which runs it; the tools, browsers
// and fonts that the caller supplies, which are not included, at the versions that the release was tested with; and
// what made and tested the package, which is not part of it.
function makeSbom() {
  const purl = `pkg:github/dmblack/sheetfed@${version}`
  const commit = git('rev-parse', 'HEAD')
  const property = (name, value) => ({ name: `sheetfed:${name}`, value })
  const files = packageFiles().map(({ path, hash }) => ({
    type: 'file', 'bom-ref': `file:${path}`, name: path, hashes: [{ alg: 'SHA-256', content: hash }]
  }))
  const debian = (name, scope, description, use) => {
    const number = info.testedWith[name]
    assert.ok(number, `build-info.json has no version for ${name}.`)
    const ref = `pkg:deb/debian/${name}@${encodeURIComponent(number)}?distro=debian-13`
    return { type: 'application', 'bom-ref': ref, name, version: number, purl: ref, scope, description,
      properties: [property('included', 'false'), property('use', use)] }
  }
  /** Identify the tested Greenfield application with its actual Maven coordinates. */
  const veraPdf = `pkg:maven/org.verapdf.apps/greenfield-apps@${encodeURIComponent(info.testedWith.veraPDF)}`
  const supplied = [
    debian('chromium', 'optional', 'Browser for HTML documents, supplied by the caller', 'html'),
    debian('chromium-headless-shell', 'optional', 'Browser for HTML documents, supplied by the caller', 'html'),
    debian('default-jre-headless', 'optional', `Java for the DocBook tools, supplied by the caller: ${info.java}`, 'docbook'),
    debian('libsaxonhe-java', 'optional', 'Saxon HE, the XSLT processor for DocBook, supplied by the caller', 'docbook'),
    debian('jing', 'optional', 'Jing, which validates DocBook, supplied by the caller', 'docbook'),
    debian('fop', 'optional', 'Apache FOP, which lays out and prints DocBook, supplied by the caller', 'docbook'),
    { type: 'application', 'bom-ref': veraPdf, name: 'veraPDF', version: info.testedWith.veraPDF,
      purl: veraPdf, scope: 'optional',
      description: 'Validates final PDF/A documents, supplied by the caller',
      properties: [property('included', 'false'), property('use', 'pdfa')] },
    debian('docbook-xsl-ns', 'optional', 'The DocBook XSL stylesheets, supplied by the caller', 'docbook'),
    debian('docbook5-xml', 'optional', 'The DocBook 5 schema, supplied by the caller', 'docbook'),
    debian('fonts-liberation', 'optional', "Fonts of Sheetfed's default DocBook house style, supplied by the caller", 'docbook'),
    debian('fonts-dejavu-core', 'optional', "Symbol fonts of Sheetfed's default DocBook house style, supplied by the caller", 'docbook'),
    debian('fonts-dejavu-extra', 'optional', "Symbol fonts of Sheetfed's default DocBook house style, supplied by the caller", 'docbook')
  ]
  const tested = [
    debian('fonts-freefont-ttf', 'excluded', 'Fonts used only by the tests', 'test'),
    debian('poppler-utils', 'excluded', 'Poppler, used only by the tests to read PDFs', 'test'),
    { type: 'application', 'bom-ref': `pkg:npm/npm@${info.npm}`, name: 'npm', version: info.npm, purl: `pkg:npm/npm@${info.npm}`,
      scope: 'excluded', description: 'Made the package', properties: [property('included', 'false'), property('use', 'build')] }
  ]
  const node = {
    type: 'platform', 'bom-ref': 'node', name: 'node', version: '>=26', scope: 'required',
    description: `Runs Sheetfed. Not included. Tested with Node ${info.node}.`,
    properties: [property('included', 'false'), property('tested', info.node)]
  }
  return {
    bomFormat: 'CycloneDX',
    specVersion: '1.6',
    serialNumber: `urn:uuid:${uuidFrom(packageHash)}`,
    version: 1,
    metadata: {
      component: {
        type: 'library',
        'bom-ref': purl,
        name: 'sheetfed',
        version,
        purl,
        description: 'Publishes DocBook and HTML documents to checked PDFs. It has no npm runtime dependencies.',
        hashes: [{ alg: 'SHA-256', content: packageHash }],
        licenses: [{ license: { id: 'MIT' } }],
        externalReferences: [{ type: 'vcs', url: `https://github.com/dmblack/sheetfed/tree/${commit}` }],
        components: files
      }
    },
    components: [node, ...supplied, ...tested],
    dependencies: [
      { ref: purl, dependsOn: [node, ...supplied].map((component) => component['bom-ref']) },
      ...[node, ...supplied, ...tested].map((component) => ({ ref: component['bom-ref'], dependsOn: [] }))
    ]
  }
}

// Each file in the package, by its path inside it, with its SHA-256 hash.
function packageFiles() {
  const paths = execFileSync('tar', ['-tzf', join(dist, name)]).toString().split('\n').filter((path) => path && !path.endsWith('/'))
  return paths.sort().map((path) => ({
    path: path.replace(/^package\//, ''),
    hash: createHash('sha256').update(execFileSync('tar', ['-xzOf', join(dist, name), path], { maxBuffer: 64 * 1024 * 1024 })).digest('hex')
  }))
}

// A version 4 style UUID made from a hash, so the same package always has the same SBOM.
function uuidFrom(hash) {
  const hex = `${hash.slice(0, 12)}4${hash.slice(13, 16)}${((parseInt(hash[16], 16) & 3) | 8).toString(16)}${hash.slice(17, 32)}`
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`
}
