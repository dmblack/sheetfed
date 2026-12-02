// Creates the release files in release/ from a binary that has already been tested.
// Usage: node ci/release/package.js <version> <folder with the tested dist files> <build-info.json> <test log>
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const [version, dist, infoFile, logFile] = process.argv.slice(2)
assert.match(version ?? '', /^[A-Za-z0-9._-]+$/, 'The version is not valid.')
const info = JSON.parse(readFileSync(infoFile, 'utf8'))
const sha256 = (file) => createHash('sha256').update(readFileSync(file)).digest('hex')
const git = (...args) => execFileSync('git', args, { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim()
const writeJson = (name, value) => writeFileSync(join('release', name), `${JSON.stringify(value, null, 2)}\n`)

// ci/test.sh prints the binary's hash only after every test has passed.
const binaryHash = sha256(join(dist, 'sheetfed'))
const tested = /^([0-9a-f]{64}) {2}dist\/sheetfed$/m.exec(readFileSync(logFile, 'utf8'))?.[1]
assert.equal(tested, binaryHash, 'This is not the binary that passed the tests.')

const binary = `sheetfed-${version}-${info.platform}`
mkdirSync('release') // Stops if the folder exists, so old files cannot be included.
copyFileSync(join(dist, 'sheetfed'), join('release', binary))
copyFileSync(join(dist, 'LICENSE'), join('release', 'LICENSE'))
copyFileSync(join(dist, 'LICENSE-node.txt'), join('release', 'LICENSE-node.txt'))
writeFileSync(join('release', 'CHANGELOG.md'), makeChangelog())
writeJson('sbom.cdx.json', makeSbom())

const { nodeComponents, ...details } = info
const files = readdirSync('release').sort().map((name) => {
  const path = join('release', name)
  return { name, size: readFileSync(path).length, sha256: sha256(path) }
})
writeJson('manifest.json', { version, commit: git('rev-parse', 'HEAD'), ...details, files })
const sums = readdirSync('release').sort().map((name) => `${sha256(join('release', name))}  ${name}\n`).join('')
writeFileSync(join('release', 'SHA256SUMS'), sums)
process.stdout.write(sums)

// A release candidate lists changes since the last tag. Other releases list changes since the last one
// that was not a candidate.
function makeChangelog() {
  const skip = /-rc\d*$/.test(version) ? [] : ['--exclude', '*-rc*']
  let previous = null
  try {
    previous = git('describe', '--tags', '--abbrev=0', '--match', '20[0-9][0-9].*', ...skip, 'HEAD^')
  } catch { /* This is the first release. */ }

  const groups = { 'Breaking changes': [], Added: [], Fixed: [], 'Other changes': [] }
  const log = git('log', '--no-merges', '--format=%h%x1f%s%x1f%b%x1e', previous ? `${previous}..HEAD` : 'HEAD')
  for (const entry of log.split('\x1e').map((text) => text.trim()).filter(Boolean)) {
    const [hash, subject, body = ''] = entry.split('\x1f')
    const [, type, isBreaking, text] = /^(\w+)(?:\([^)]*\))?(!)?: (.+)$/.exec(subject) ?? [null, '', '', subject]
    const note = /^BREAKING CHANGE: ([^]+?)(?:\n\n|$(?![^]))/m.exec(body)?.[1].replace(/\s+/g, ' ')
    groups[{ feat: 'Added', fix: 'Fixed' }[type] ?? 'Other changes'].push(`- ${text} (${hash})`)
    if (isBreaking || note) groups['Breaking changes'].push(`- ${note ?? text} (${hash})`)
  }
  const sections = Object.entries(groups).filter(([, items]) => items.length)
    .map(([title, items]) => `## ${title}\n\n${items.join('\n')}\n`)
  const intro = previous ? `Changes since ${previous}.` : 'This is the first release.'
  return [`# Sheetfed ${version}\n`, `${intro}\n`, ...sections].join('\n')
}

// CycloneDX. The binary contains Sheetfed, Node and the components that Node reports.
function makeSbom() {
  const interfaces = ['node', 'modules', 'napi'] // Node is listed separately. The others are not components.
  const data = ['cldr', 'tz', 'unicode']
  const components = Object.entries(info.nodeComponents)
    .filter(([name]) => !interfaces.includes(name))
    .map(([name, number]) => ({
      type: data.includes(name) ? 'data' : 'library', 'bom-ref': `node:${name}@${number}`, name, version: number
    }))
  const node = `pkg:generic/node@${info.node.version}`
  const esbuild = `pkg:npm/esbuild@${info.esbuild}`
  return {
    bomFormat: 'CycloneDX',
    specVersion: '1.6',
    version: 1,
    metadata: {
      component: {
        type: 'application',
        'bom-ref': 'sheetfed',
        name: 'sheetfed',
        version,
        hashes: [{ alg: 'SHA-256', content: binaryHash }],
        licenses: [{ license: { id: 'MIT' } }]
      }
    },
    components: [
      {
        type: 'platform', 'bom-ref': node, name: 'node', version: info.node.version, purl: node,
        licenses: [{ license: { name: 'Node.js and its components: see LICENSE-node.txt' } }]
      },
      ...components,
      {
        type: 'application', 'bom-ref': esbuild, name: 'esbuild', version: info.esbuild, purl: esbuild,
        scope: 'excluded', description: 'Only used for the build', licenses: [{ license: { id: 'MIT' } }]
      }
    ],
    dependencies: [
      { ref: 'sheetfed', dependsOn: [node] },
      { ref: node, dependsOn: components.map((component) => component['bom-ref']) }
    ]
  }
}
