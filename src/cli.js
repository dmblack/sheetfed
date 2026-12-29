#!/usr/bin/env node
import { randomUUID } from 'node:crypto'
import { lstat, mkdir, open, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { basename, dirname, join, parse, resolve, sep } from 'node:path'
import { parseArgs } from 'node:util'
import { chromium } from './chromium.js'
import { readToolsFile } from './fop.js'
import { createMarkings, environmentPolicy, isDocBook, JobError, PolicyError, publish, publishWithLayout } from './publish.js'
import { VERSION } from './version.js'


const HELP = `Usage: sheetfed <job.json> <output.pdf> --tools <tools.json> [options]   (DocBook: .xml or .dbk)
       sheetfed <job.json> <output.pdf> --browser <path> [options]      (HTML)

Use - as the output to write the PDF to standard output. Messages go to standard error.

  --tools <file>        JSON with the paths of java, saxon, jing, fop, docbookXsl, docbookRng, fonts and optional veraPdf;
                        paths that start with ./ or ../ are relative to the file. Default: SHEETFED_TOOLS
  --layout <file>       DocBook: also write where each part with an xml:id is printed, as JSON
  --intermediate <file> DocBook: also write the pages as FOP laid them out, in FOP's intermediate format (XML)
  --glyphs <file>       DocBook: also write where each glyph of the intermediate format's text is printed, as JSON
  --resources <folder>  DocBook: also write the fonts and images that the pages use, with resources.json
  --stylesheet <file>   DocBook: an XSL stylesheet that customises DocBook XSL. It is code that runs with your
                        access, so use only stylesheets you trust. Repeat to add more.
  --browser <path>      Chromium or chromium-headless-shell
  --file <name>=<path>  Supply a file from outside the job folder. Repeat to add more.
  --markings <module>   Replace the markings with a function, or restyle them with { style, maxLength }
  --policy <module>     Add a policy that can refuse the job. Repeat to add more.
  --finish <module>     Add a finisher. Repeat to add more; they run in order.
  --timeout <seconds>   Time limit for the whole job (default 120)
  --strict              Only allow markings listed in CLASSIFICATION and DLM
  --help, --version

Exit codes: 0 published, 1 failed, 2 invalid command or job, 3 refused by a policy,
130 or 143 stopped by SIGINT or SIGTERM`

class UsageError extends Error {}
const SIGNALS = { SIGINT: 130, SIGTERM: 143 }
const stop = new AbortController()
let stoppedBy

// The first signal cleans up. The handler then goes away, so a second one stops immediately.
for (const name of Object.keys(SIGNALS)) {
  process.once(name, () => {
    stoppedBy ??= name
    stop.abort(new Error(`Stopped by ${name}.`))
  })
}

function readArguments() {
  try {
    return parseArgs({
      allowPositionals: true,
      options: {
        browser: { type: 'string' },
        tools: { type: 'string' },
        layout: { type: 'string' },
        intermediate: { type: 'string' },
        glyphs: { type: 'string' },
        resources: { type: 'string' },
        stylesheet: { type: 'string', multiple: true, default: [] },
        file: { type: 'string', multiple: true, default: [] },
        finish: { type: 'string', multiple: true, default: [] },
        markings: { type: 'string' },
        policy: { type: 'string', multiple: true, default: [] },
        strict: { type: 'boolean' },
        timeout: { type: 'string', default: '120' },
        help: { type: 'boolean' },
        version: { type: 'boolean' }
      }
    })
  } catch (error) {
    throw new UsageError(error.message)
  }
}

async function readJob(file) {
  try {
    return JSON.parse(await readFile(file, 'utf8'))
  } catch (error) {
    throw new UsageError(`Cannot read job ${file}: ${error.message}`)
  }
}

// Finishers and policies are code, so they come from the command line and never from the job file.
// require() loads CommonJS and ES modules, but not ES modules with top-level await. It was chosen for the binary that
// Sheetfed was built as before, where import() could not load outside files.
function load(file) {
  const path = resolve(file)
  const module = createRequire(path)(path)
  return module.default ?? module
}

function loadFinisher(file) {
  const finisher = load(file)
  if (typeof finisher.run !== 'function') throw new UsageError(`${file} does not export a finisher.`)
  return finisher
}

function loadPolicy(file) {
  const policy = load(file)
  if (typeof policy !== 'function') throw new UsageError(`${file} does not export a policy function.`)
  return policy
}

function loadMarkings(file) {
  const markings = load(file)
  if (typeof markings === 'function') return markings
  try {
    return createMarkings(markings)
  } catch (error) {
    throw new UsageError(`${file}: ${error.message}`)
  }
}

async function readTools(file) {
  try {
    return await readToolsFile(file)
  } catch (error) {
    throw new UsageError(error.code === 'ENOENT' || error instanceof SyntaxError ? `Cannot read tools ${file}: ${error.message}` : `${file}: ${error.message}`)
  }
}

function readFiles(values) {
  const files = new Map()
  for (const value of values) {
    const [, name, path] = /^([^=]+)=(.+)$/s.exec(value) ?? []
    if (!name) throw new UsageError(`--file must look like name=path: ${value}`)
    if (files.has(name)) throw new UsageError(`--file was given twice for ${name}.`)
    files.set(name, path)
  }
  return Object.fromEntries(files)
}

/**
 * Resolves existing path components and retains missing suffixes for destinations not yet created.
 * @param {string} file Absolute or relative destination, or its parent directory.
 * @returns {Promise<{path: string, existing: string}>} Canonical path and its nearest existing ancestor.
 */
async function outputPath(file) {
  // Preserve parent segments until realpath resolves them after any directory symlinks or junctions.
  let candidate = file
  const suffix = []
  for (;;) {
    try {
      const existing = await realpath(candidate)
      return { path: join(existing, ...suffix), existing }
    } catch (error) {
      if (error.code !== 'ENOENT' || dirname(candidate) === candidate) throw error
      suffix.unshift(basename(candidate))
      candidate = dirname(candidate)
    }
  }
}

/**
 * Checks actual directory case behavior only when two destination spellings could collide.
 * @param {string} directory Existing directory in which a case-only name difference must be resolved.
 * @returns {Promise<boolean>} Whether the filesystem aliases the probe's upper- and lowercase spellings.
 */
async function ignoresCase(directory) {
  const file = join(directory, `.sheetfed-output-case-${randomUUID()}`)
  const handle = await open(file, 'wx', 0o600)
  try {
    const original = await handle.stat({ bigint: true })
    try {
      const other = await lstat(join(directory, basename(file).toUpperCase()), { bigint: true })
      return original.dev === other.dev && original.ino === other.ino
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
      return false
    }
  } finally {
    try { await handle.close() } finally { await rm(file, { force: true }) }
  }
}

/**
 * Resolves case-only path differences component by component, using existing directory identities first.
 * @param {{path: string, directory: boolean}} left Canonical destination with its original leaf spelling.
 * @param {{path: string, directory: boolean}} right Destination whose case-folded spelling overlaps the first.
 * @param {Map<string, Promise<boolean>>} cases Cached case probes for genuinely unresolved directory entries.
 * @returns {Promise<boolean>} Whether all differing components refer to the same destination or containing directory.
 */
async function caseAliases(left, right, cases) {
  const a = left.path.split(sep)
  const b = right.path.split(sep)
  const rootLength = parse(left.path).root.split(sep).length - 1
  for (let index = rootLength; index < Math.min(a.length, b.length); index += 1) {
    if (a[index] === b[index]) continue
    /** Missing entries need a directory case probe; inaccessible entries retain their filesystem error. */
    const details = async (file) => {
      try { return await stat(file, { bigint: true }) } catch (error) {
        if (error.code !== 'ENOENT') throw error
        return null
      }
    }
    // Only directory components are followed: file leaves are independent atomic rename destinations.
    if ((index < a.length - 1 || left.directory) && (index < b.length - 1 || right.directory)) {
      const first = await details(a.slice(0, index + 1).join(sep))
      const second = await details(b.slice(0, index + 1).join(sep))
      if (first?.isDirectory() && second?.isDirectory()) {
        if (first.dev !== second.dev || first.ino !== second.ino) return false
        continue
      }
    }
    const { existing } = await outputPath(a.slice(0, index).join(sep) || parse(left.path).root)
    if (!cases.has(existing)) cases.set(existing, ignoresCase(existing))
    if (!await cases.get(existing)) return false
  }
  return true
}

/**
 * Checks identical destinations and resource-directory containment after resolving directory aliases.
 * File leaves stay unresolved because atomic rename replaces a leaf symlink or hardlink independently.
 * @param {Array<{name: string, file: string, directory?: boolean}>} destinations Outputs in write order.
 * @returns {Promise<string|undefined>} Name of the first conflicting output, before publishing or output writes.
 */
async function conflictingOutput(destinations) {
  const taken = []
  const cases = new Map()
  /** Tests containment by whole path components, including filesystem roots. */
  const inside = (folder, file) => file.startsWith(folder.endsWith(sep) ? folder : `${folder}${sep}`)
  /** Compares a pair with the same case handling for both equality and resource containment. */
  const overlaps = (left, right) => left.path === right.path || (left.directory && inside(left.path, right.path)) || (right.directory && inside(right.path, left.path))
  for (const { name, file, directory = false } of destinations) {
    if (file === '-') return name
    const place = directory ? (await outputPath(file)).path : join((await outputPath(dirname(file))).path, basename(file))
    const current = { path: place, directory }
    for (const other of taken) {
      if (overlaps(current, other)) return name
      if (!overlaps({ ...current, path: place.toLowerCase() }, { ...other, path: other.path.toLowerCase() })) continue
      if (await caseAliases(current, other, cases)) return name
    }
    taken.push(current)
  }
}

// Write beside the target, then rename, so that a failed write never damages an existing file.
async function save(output, bytes) {
  if (output === '-') {
    return new Promise((done, fail) => process.stdout.write(bytes, (error) => (error ? fail(error) : done())))
  }
  const partial = `${output}.${randomUUID()}.partial`
  try {
    await writeFile(partial, bytes, { flag: 'wx', signal: stop.signal })
    await rename(partial, output)
  } finally {
    await rm(partial, { force: true })
  }
}

async function main() {
  const { values, positionals } = readArguments()
  if (values.help) return console.log(HELP)
  if (values.version) return console.log(VERSION)
  if (positionals.length !== 2) throw new UsageError(HELP)

  const seconds = Number(values.timeout)
  if (!(seconds > 0 && seconds <= 86_400)) throw new UsageError('--timeout must be from just above 0 to 86400 seconds.')

  const [jobFile, output] = positionals
  const job = await readJob(jobFile)
  const docbook = isDocBook(job)
  // A self-contained distribution's launcher sets SHEETFED_TOOLS to its own tools.
  const tools = values.tools ?? (process.env.SHEETFED_TOOLS || undefined)
  if (docbook && !tools) throw new UsageError(`${job.document} is DocBook, so --tools is required.\n\n${HELP}`)
  if (!docbook && !values.browser) throw new UsageError(`${job.document ?? 'The document'} is HTML, so --browser is required.\n\n${HELP}`)
  // The layout and what comes with it are only for DocBook, and each is written to a place of its own.
  const extras = ['layout', 'intermediate', 'glyphs', 'resources'].filter((name) => values[name] !== undefined)
  for (const name of extras) if (!docbook) throw new UsageError(`--${name} can only be used with a DocBook document.`)
  if (values.stylesheet.length && !docbook) throw new UsageError('--stylesheet can only be used with a DocBook document.')
  const conflict = await conflictingOutput([
    ...(output === '-' ? [] : [{ name: 'pdf', file: output }]),
    ...extras.map((name) => ({ name, file: values[name], directory: name === 'resources' }))
  ])
  if (conflict) {
    throw new UsageError(`--${conflict} must be a ${conflict === 'resources' ? 'folder' : 'file'} of its own, not - or another output${conflict === 'resources' ? ' or a folder with one in it' : ''}.`)
  }
  const options = {
    fop: docbook ? await readTools(tools) : undefined,
    browser: docbook ? undefined : chromium(values.browser),
    root: dirname(jobFile),
    files: readFiles(values.file),
    stylesheets: values.stylesheet.map((file) => resolve(file)),
    markings: values.markings ? loadMarkings(values.markings) : undefined,
    // Added policies cannot replace the environment policy here.
    policies: [environmentPolicy({ strict: values.strict }), ...values.policy.map(loadPolicy)],
    finishers: values.finish.map(loadFinisher),
    timeout: seconds * 1000,
    signal: stop.signal
  }
  if (!extras.length) return save(output, await publish(job, options))
  const { pdf, layout, intermediate, glyphs, resources } = await publishWithLayout(job, options)
  await save(output, pdf)
  if (values.layout !== undefined) await save(values.layout, Buffer.from(`${JSON.stringify(layout)}\n`))
  if (values.intermediate !== undefined) await save(values.intermediate, intermediate)
  if (values.glyphs !== undefined) await save(values.glyphs, Buffer.from(`${JSON.stringify({ pages: glyphs })}\n`))
  if (values.resources !== undefined) await saveResources(values.resources, resources)
}

// Writes each font and image to a file named by its hash, and resources.json, which lists them without their bytes.
async function saveResources(folder, { fonts, images }) {
  const file = (kind, { sha256, bytes }, extension) => ({ path: `${kind}/${sha256}${extension}`, bytes })
  const fontFiles = fonts.map((font) => file('fonts', font, new TextDecoder().decode(font.bytes.subarray(0, 4)) === 'OTTO' ? '.otf' : '.ttf'))
  const imageFiles = images.map((image) => file('images', image, { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/gif': '.gif', 'image/svg+xml': '.svg' }[image.mediaType]))
  for (const kind of ['fonts', 'images']) await mkdir(join(folder, kind), { recursive: true })
  for (const { path, bytes } of [...fontFiles, ...imageFiles]) await save(join(folder, path), bytes)
  const list = {
    fonts: fonts.map(({ bytes, ...font }, index) => ({ ...font, file: fontFiles[index].path })),
    images: images.map(({ bytes, ...image }, index) => ({ ...image, file: imageFiles[index].path }))
  }
  await save(join(folder, 'resources.json'), Buffer.from(`${JSON.stringify(list, null, 2)}\n`))
}

main().catch((error) => {
  console.error(stoppedBy ? `Stopped by ${stoppedBy}.` : error.message)
  if (stoppedBy) process.exitCode = SIGNALS[stoppedBy]
  else if (error instanceof UsageError || error instanceof JobError) process.exitCode = 2
  else if (error instanceof PolicyError) process.exitCode = 3
  else process.exitCode = 1
}).finally(() => {
  // A policy or finisher could still be running or waiting, so do not rely on Node to exit by itself.
  process.stdout.write('', () => process.exit())
})
