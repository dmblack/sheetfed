#!/usr/bin/env node
// Makes a self-contained distribution of Sheetfed for one platform: the npm package, with Node, Java, FOP, Saxon,
// Jing, the DocBook XSL stylesheets and schema, and fonts, from the files in parts.json. See
// docs/decisions/0032-self-contained-distributions.md.
//
//   node ci/distribution/build.js <linux-x64|win-x64> <dist/sheetfed-<version>.tgz> [<output folder>]
//
// Writes sheetfed-<version>-<platform>.tar.gz (Linux) or .zip (Windows) and its inventory,
// sheetfed-<version>-<platform>.cdx.json, to the output folder, which is dist/ if it is not given.
//
// Downloads are kept in SHEETFED_CACHE, or ~/.cache/sheetfed, by hash, and each is checked against parts.json
// before it is used. The files have the time of SOURCE_DATE_EPOCH, or of the commit, so that the same files give
// the same archive. Runs on Linux, with tar, xz, bzip2, unzip, zip and readelf.
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { chmodSync, cpSync, createWriteStream, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'

const here = import.meta.dirname
const [platform, packageFile, output = 'dist'] = process.argv.slice(2)
const lock = JSON.parse(readFileSync(join(here, 'parts.json'), 'utf8'))
const declared = JSON.parse(readFileSync(join(here, 'needs.json'), 'utf8'))
if (!lock.platforms.includes(platform) || !packageFile) {
  console.error(`Usage: build.js <${lock.platforms.join('|')}> <sheetfed-<version>.tgz> [<output folder>]`)
  process.exit(2)
}
const windows = platform.startsWith('win-')
const run = (command, args, options = {}) => execFileSync(command, args, { stdio: ['ignore', 'pipe', 'inherit'], maxBuffer: 1e9, ...options })
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')
const epoch = Number(process.env.SOURCE_DATE_EPOCH ?? run('git', ['log', '-1', '--format=%ct']).toString().trim())

const pkg = JSON.parse(run('tar', ['-xOzf', packageFile, 'package/package.json']).toString())
const name = `sheetfed-${pkg.version}-${platform}`
const cache = resolve(process.env.SHEETFED_CACHE ?? join(process.env.XDG_CACHE_HOME ?? join(homedir(), '.cache'), 'sheetfed'))
mkdirSync(join(cache, 'parts'), { recursive: true })
const work = mkdtempSync(join(cache, 'work-'))
const root = join(work, name)
process.on('exit', () => rmSync(work, { recursive: true, force: true }))

// Downloads each file of a part for this platform, or takes it from the cache, and checks its hash.
async function download(part) {
  const files = part.files[platform] ?? part.files.any
  if (!files) throw new Error(`parts.json has no files of ${part.name} for ${platform}.`)
  const found = []
  for (const file of files) {
    const local = join(cache, 'parts', `${file.sha256}-${file.name ?? basename(new URL(file.url).pathname)}`)
    if (!existsSync(local)) {
      // Servers sometimes fail for a moment, as Maven Central once said 404 for a file that it has, so a failed
      // download is tried twice more. The hash, not the server, decides whether the file is right.
      for (let attempt = 1; ; attempt++) {
        console.error(`Downloading ${file.url}${attempt > 1 ? ` (attempt ${attempt})` : ''}`)
        try {
          const response = await fetch(file.url)
          if (!response.ok) throw new Error(`Cannot download ${file.url}: ${response.status}`)
          await pipeline(Readable.fromWeb(response.body), createWriteStream(`${local}.part`))
          break
        } catch (error) {
          if (attempt === 3) throw error
          await new Promise((wait) => setTimeout(wait, attempt * 10_000))
        }
      }
      renameSync(`${local}.part`, local)
    }
    const hash = sha256(readFileSync(local))
    if (hash !== file.sha256) {
      rmSync(local)
      throw new Error(`${file.url} has the SHA-256 hash ${hash}, not ${file.sha256} as parts.json says.`)
    }
    found.push({ ...file, path: local })
  }
  return found
}

// Unpacks an archive into a new folder, and returns the one folder inside it, or the new folder.
function unpack(archive) {
  const into = mkdtempSync(join(work, 'unpack-'))
  if (archive.endsWith('.zip')) run('unzip', ['-q', archive, '-d', into])
  else run('tar', ['-xf', archive, '-C', into])
  const entries = readdirSync(into)
  return entries.length === 1 && statSync(join(into, entries[0])).isDirectory() ? join(into, entries[0]) : into
}

const put = (from, to) => {
  mkdirSync(dirname(join(root, to)), { recursive: true })
  cpSync(from, join(root, to), { recursive: true, dereference: true })
}
const write = (to, text, mode) => {
  mkdirSync(dirname(join(root, to)), { recursive: true })
  writeFileSync(join(root, to), text)
  if (mode) chmodSync(join(root, to), mode)
}

// Where each part goes: the files it adds, and the licence files under licenses/.
const parts = Object.fromEntries(lock.parts.map((part) => [part.name, part]))
const placed = {}
const place = {
  async node([{ path }]) {
    const from = unpack(path)
    // Only Node itself: npm, its headers and its documentation are not needed to run Sheetfed.
    put(join(from, windows ? 'node.exe' : 'bin/node'), windows ? 'node/node.exe' : 'node/bin/node')
    put(join(from, 'LICENSE'), 'licenses/node/LICENSE')
  },
  async java([{ path }]) {
    const from = unpack(path)
    put(from, 'java')
    put(join(from, 'NOTICE'), 'licenses/java/NOTICE')
    put(join(from, 'legal'), 'licenses/java/legal')
  },
  async fop([{ path }]) {
    const from = unpack(path)
    // FOP's jar finds its libraries by its manifest, in its own folder, so all of them go in one folder.
    for (const folder of ['fop/build', 'fop/lib']) {
      for (const file of readdirSync(join(from, folder)).sort()) {
        if (file.endsWith('.jar')) put(join(from, folder, file), `tools/fop/${file}`)
        else if (folder === 'fop/lib' && /LICENSE|NOTICE|README\.dom/.test(file)) put(join(from, folder, file), `licenses/fop/lib/${file}`)
      }
    }
    put(join(from, 'LICENSE'), 'licenses/fop/LICENSE')
    put(join(from, 'NOTICE'), 'licenses/fop/NOTICE')
  },
  async saxon([jar, licence]) {
    put(jar.path, `tools/saxon/${basename(new URL(jar.url).pathname)}`)
    put(licence.path, 'licenses/saxon/MPL-2.0.txt')
  },
  async jing([jar, licence]) {
    put(jar.path, `tools/jing/${basename(new URL(jar.url).pathname)}`)
    put(licence.path, 'licenses/jing/copying.txt')
  },
  async 'docbook-xsl'([{ path }]) {
    const from = unpack(path)
    // The folders that the FO stylesheets use.
    for (const item of ['fo', 'common', 'lib', 'highlighting', 'profiling', 'html', 'images', 'VERSION', 'VERSION.xsl', 'COPYING']) {
      put(join(from, item), `tools/docbook-xsl/${item}`)
    }
    put(join(from, 'COPYING'), 'licenses/docbook-xsl/COPYING')
  },
  async 'docbook-schema'([{ path }]) {
    const from = unpack(path)
    put(join(from, 'rng/docbook.rng'), 'tools/docbook-schema/docbook.rng')
    const notice = /<!--\s*(This file is part of DocBook V5\.0[^]*?)-->/.exec(readFileSync(join(from, 'rng/docbook.rng'), 'utf8'))?.[1]
    if (!notice?.includes('Permission to use')) throw new Error('Cannot find the licence in docbook.rng.')
    write('licenses/docbook-schema/NOTICE', `From tools/docbook-schema/docbook.rng:\n\n${notice.replace(/^ {4}/gm, '').trim()}\n`)
  },
  async 'liberation-fonts'([{ path }]) {
    const from = unpack(path)
    for (const file of readdirSync(from).filter((file) => file.endsWith('.ttf')).sort()) put(join(from, file), `tools/fonts/liberation/${file}`)
    put(join(from, 'LICENSE'), 'licenses/liberation-fonts/LICENSE')
    put(join(from, 'AUTHORS'), 'licenses/liberation-fonts/AUTHORS')
  },
  async 'dejavu-fonts'([{ path }]) {
    const from = unpack(path)
    // Only DejaVu Sans, which the default house style uses for symbols.
    for (const file of ['DejaVuSans.ttf', 'DejaVuSans-Bold.ttf', 'DejaVuSans-Oblique.ttf', 'DejaVuSans-BoldOblique.ttf']) {
      put(join(from, 'ttf', file), `tools/fonts/dejavu/${file}`)
    }
    put(join(from, 'LICENSE'), 'licenses/dejavu-fonts/LICENSE')
    put(join(from, 'AUTHORS'), 'licenses/dejavu-fonts/AUTHORS')
  }
}

for (const part of lock.parts) {
  if (!place[part.name]) throw new Error(`build.js does not know where to put ${part.name}.`)
  const before = new Set(listFiles(root))
  const downloads = await download(part)
  await place[part.name](downloads)
  placed[part.name] = { downloads, files: listFiles(root).filter((file) => !before.has(file)) }
}

// Sheetfed itself: the package, unchanged, and its licence.
const app = unpack(resolve(packageFile))
put(app, 'app')
put(join(app, 'LICENSE'), 'licenses/sheetfed/LICENSE')

// The tools, with paths relative to tools.json, so that the folder can be moved.
const java = windows ? '../java/bin/java.exe' : '../java/bin/java'
const original = JSON.parse(readFileSync(join(here, '../tools.json'), 'utf8'))
const fontFile = { '/usr/share/fonts/truetype/liberation/': './fonts/liberation/', '/usr/share/fonts/truetype/dejavu/': './fonts/dejavu/' }
write('tools/tools.json', `${JSON.stringify({
  java,
  saxon: `./saxon/Saxon-HE-${parts.saxon.version}.jar`,
  jing: `./jing/jing-${parts.jing.version}.jar`,
  fop: `./fop/fop-${parts.fop.version}.jar`,
  docbookXsl: './docbook-xsl',
  docbookRng: './docbook-schema/docbook.rng',
  // The same fonts as the tests use, from the same projects.
  fonts: original.fonts.map((font) => {
    const [from, to] = Object.entries(fontFile).find(([prefix]) => font.path.startsWith(prefix)) ?? []
    if (!from) throw new Error(`ci/tools.json has a font that is not in a distribution: ${font.path}`)
    return { ...font, path: to + font.path.slice(from.length) }
  })
}, null, 2)}\n`)
for (const font of JSON.parse(readFileSync(join(root, 'tools/tools.json'), 'utf8')).fonts) {
  if (!existsSync(join(root, 'tools', font.path))) throw new Error(`tools.json names a font that is not in the distribution: ${font.path}`)
}

// The launchers run the bundled Node, without NODE_OPTIONS, with the bundled tools unless others are given.
if (windows) {
  write('bin/sheetfed.cmd', [
    '@echo off',
    'rem Runs Sheetfed with the Node and DocBook tools in this folder.',
    'setlocal',
    'set "NODE_OPTIONS="',
    'if not defined SHEETFED_TOOLS set "SHEETFED_TOOLS=%~dp0..\\tools\\tools.json"',
    '"%~dp0..\\node\\node.exe" "%~dp0..\\app\\src\\cli.js" %*',
    'exit /b %ERRORLEVEL%',
    ''
  ].join('\r\n'))
} else {
  write('bin/sheetfed', [
    '#!/bin/sh',
    '# Runs Sheetfed with the Node and DocBook tools in this folder.',
    'set -eu',
    'here="$(dirname -- "$(readlink -f -- "$0")")/.."',
    'unset NODE_OPTIONS',
    'SHEETFED_TOOLS="${SHEETFED_TOOLS:-$here/tools/tools.json}" exec "$here/node/bin/node" "$here/app/src/cli.js" "$@"',
    ''
  ].join('\n'), 0o755)
}
const launcher = windows ? 'bin\\sheetfed.cmd' : 'bin/sheetfed'
write('README.txt', [
  `Sheetfed ${pkg.version} for ${platform}`,
  '',
  'Everything that Sheetfed needs to publish DocBook is in this folder: Node, Java, Apache FOP, Saxon, Jing, the',
  'DocBook XSL stylesheets and schema, and the Liberation and DejaVu fonts. Nothing needs to be installed.',
  '',
  `  ${launcher} job.json out.pdf`,
  '',
  '--tools chooses other DocBook tools. HTML jobs need a Chromium browser, given with --browser.',
  'licenses/ has the licence of each part, and inventory.json lists every file with its hash, and each part',
  'with its version, licence and source, and what it needs from the operating system.',
  '',
  'See https://github.com/dmblack/sheetfed',
  ''
].join(windows ? '\r\n' : '\n'))

// What the distribution needs from the operating system, from needs.json. On Linux, every library that a bundled
// program loads, and does not bring, must be declared there, unless Sheetfed never loads that program; and the
// newest version of the C library that they use is found.
const needs = declared[platform]
for (const file of Object.keys(needs.notLoaded)) if (!existsSync(join(root, file))) throw new Error(`needs.json names ${file}, which is not in the distribution.`)
if (!windows) {
  const own = new Set(listFiles(root).map((file) => basename(file)))
  const undeclared = []
  needs.glibc = '0'
  for (const file of listFiles(root)) {
    const bytes = readFileSync(join(root, file))
    if (bytes.length < 4 || bytes.readUInt32BE(0) !== 0x7f454c46 || needs.notLoaded[file]) continue
    const dynamic = run('readelf', ['-d', '-W', join(root, file)]).toString()
    for (const [, library] of dynamic.matchAll(/\(NEEDED\)\s+Shared library: \[([^\]]+)\]/g)) {
      if (!own.has(library) && !needs.libraries[library]) undeclared.push(`${file} loads ${library}`)
    }
    for (const [, version] of run('readelf', ['-V', '-W', join(root, file)]).toString().matchAll(/GLIBC_(\d+(?:\.\d+)+)/g)) {
      if (version.localeCompare(needs.glibc, undefined, { numeric: true }) > 0) needs.glibc = version
    }
  }
  if (undeclared.length) throw new Error(`Declare these in ci/distribution/needs.json, after testing where nothing else is installed:\n  ${undeclared.join('\n  ')}`)
}

// The inventory: every file with its hash, in the part it comes from, and what the distribution needs.
const hashOf = (file) => sha256(readFileSync(join(root, file)))
// A file that Sheetfed never loads says why, so that what it would need from the system is not needed.
const fileComponent = (file) => ({
  type: 'file', name: file, hashes: [{ alg: 'SHA-256', content: hashOf(file) }],
  ...(needs.notLoaded[file] ? { properties: [{ name: 'sheetfed:not-loaded', value: needs.notLoaded[file] }] } : {})
})
const licence = ({ id, name }) => [id ? (id.includes(' WITH ') ? { expression: id } : { license: { id } }) : { license: { name } }]
const accounted = new Set()
const claim = (files) => files.map((file) => {
  if (accounted.has(file)) throw new Error(`${file} is in two parts.`)
  accounted.add(file)
  return fileComponent(file)
})
const appFiles = listFiles(root).filter((file) => file.startsWith('app/'))
const components = [
  {
    type: 'application', 'bom-ref': 'sheetfed', name: 'sheetfed', version: pkg.version, description: pkg.description,
    licenses: [{ license: { id: pkg.license } }], purl: `pkg:github/dmblack/sheetfed@${pkg.version}`,
    externalReferences: [{ type: 'vcs', url: 'https://github.com/dmblack/sheetfed' }],
    components: claim(appFiles)
  },
  ...lock.parts.map((part) => ({
    type: ['node', 'java'].includes(part.name) ? 'application' : part.name.endsWith('fonts') || part.name === 'docbook-schema' ? 'data' : 'library',
    'bom-ref': part.name, name: part.title, version: part.version, licenses: licence(part.licence), purl: part.purl,
    externalReferences: [
      { type: 'website', url: part.website },
      ...placed[part.name].downloads.map((file) => ({ type: 'distribution', url: file.url, hashes: [{ alg: 'SHA-256', content: file.sha256 }] }))
    ],
    components: claim(placed[part.name].files)
  }))
]
const rest = listFiles(root).filter((file) => !accounted.has(file))
components.push({ type: 'application', 'bom-ref': 'distribution-files', name: 'Launcher, tools file, read-me and licence copies', version: pkg.version, components: claim(rest) })

const required = (type, name, description, properties = []) => ({
  type, 'bom-ref': `needs-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`, name, scope: 'required', description,
  properties: [{ name: 'sheetfed:included', value: 'false' }, ...properties]
})
const tested = { name: 'sheetfed:tested', value: needs.tested }
const prerequisites = [
  required('operating-system', windows ? 'Windows' : 'Linux', `${needs.system}.`, [tested]),
  ...(windows ? [] : [required('library', 'GNU C Library', `glibc ${needs.glibc} or later, the newest version that the bundled programs use.`, [{ name: 'sheetfed:minimum-version', value: needs.glibc }])]),
  ...Object.entries(needs.libraries).map(([library, description]) => required('library', library, description))
]

const inventory = {
  bomFormat: 'CycloneDX',
  specVersion: '1.6',
  serialNumber: '',
  version: 1,
  metadata: {
    timestamp: new Date(epoch * 1000).toISOString().replace('.000Z', 'Z'),
    component: {
      type: 'application', 'bom-ref': 'distribution', name, version: pkg.version,
      description: `Sheetfed ${pkg.version}, self-contained for ${platform}`,
      properties: [{ name: 'sheetfed:platform', value: platform }]
    }
  },
  components: [...components, ...prerequisites],
  dependencies: [
    { ref: 'distribution', dependsOn: [...components.map((component) => component['bom-ref']), ...prerequisites.map((component) => component['bom-ref'])] }
  ]
}
// The same files give the same serial number.
const digest = sha256(JSON.stringify(inventory))
inventory.serialNumber = `urn:uuid:${digest.slice(0, 8)}-${digest.slice(8, 12)}-5${digest.slice(13, 16)}-${((parseInt(digest[16], 16) & 3) | 8).toString(16)}${digest.slice(17, 20)}-${digest.slice(20, 32)}`
const inventoryText = `${JSON.stringify(inventory, null, 2)}\n`
write('inventory.json', inventoryText)

// The archive, with its files in order and the same times, owners and modes each time.
for (const file of [...listFiles(root), ...listFolders(root)]) utimesSync(join(root, file), epoch, epoch)
utimesSync(root, epoch, epoch)
mkdirSync(output, { recursive: true })
const archive = resolve(output, `${name}${windows ? '.zip' : '.tar.gz'}`)
rmSync(archive, { force: true })
if (windows) {
  const entries = [name, ...[...listFolders(root), ...listFiles(root)].map((file) => `${name}/${file}`)].sort()
  run('zip', ['-q', '-X', '-9', '-@', archive], { cwd: work, input: entries.join('\n'), stdio: ['pipe', 'pipe', 'inherit'], env: { ...process.env, TZ: 'UTC' } })
} else {
  const tar = run('tar', ['--sort=name', `--mtime=@${epoch}`, '--owner=0', '--group=0', '--numeric-owner', '--format=gnu', '-C', work, '-cf', '-', name])
  writeFileSync(archive, run('gzip', ['-n', '-9'], { input: tar, stdio: ['pipe', 'pipe', 'inherit'] }))
}
writeFileSync(resolve(output, `${name}.cdx.json`), inventoryText)
console.log(archive)

function listFiles(folder, prefix = '') {
  if (!existsSync(folder)) return []
  return readdirSync(folder).sort().flatMap((entry) => {
    const path = join(folder, entry)
    const name = prefix ? `${prefix}/${entry}` : entry
    const stat = lstatSync(path)
    if (stat.isSymbolicLink()) throw new Error(`${name} is a link, which a distribution must not have.`)
    return stat.isDirectory() ? listFiles(path, name) : [name]
  })
}

function listFolders(folder, prefix = '') {
  return readdirSync(folder).sort().flatMap((entry) => {
    const path = join(folder, entry)
    const name = prefix ? `${prefix}/${entry}` : entry
    return lstatSync(path).isDirectory() ? [name, ...listFolders(path, name)] : []
  })
}

