#!/usr/bin/env node
import { randomUUID } from 'node:crypto'
import { readFile, rename, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { chromium } from './chromium.js'
import { fop } from './fop.js'
import { createMarkings, environmentPolicy, isDocBook, JobError, PolicyError, publish, publishWithLayout } from './publish.js'
import { VERSION } from './version.js'


const HELP = `Usage: sheetfed <job.json> <output.pdf> --tools <tools.json> [options]   (DocBook: .xml or .dbk)
       sheetfed <job.json> <output.pdf> --browser <path> [options]      (HTML)

Use - as the output to write the PDF to standard output. Messages go to standard error.

  --tools <file>        JSON with the paths of java, saxon, jing, fop, docbookXsl and docbookRng
  --layout <file>       DocBook: also write where each part with an xml:id is printed, as JSON
  --intermediate <file> DocBook: also write the pages as FOP laid them out, in FOP's intermediate format (XML)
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
// require() also works in the compiled binary, where import() cannot load outside files.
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
  let paths
  try {
    paths = JSON.parse(await readFile(file, 'utf8'))
  } catch (error) {
    throw new UsageError(`Cannot read tools ${file}: ${error.message}`)
  }
  try {
    return fop(paths)
  } catch (error) {
    throw new UsageError(`${file}: ${error.message}`)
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
  if (docbook && !values.tools) throw new UsageError(`${job.document} is DocBook, so --tools is required.\n\n${HELP}`)
  if (!docbook && !values.browser) throw new UsageError(`${job.document ?? 'The document'} is HTML, so --browser is required.\n\n${HELP}`)
  if (values.layout !== undefined && !docbook) throw new UsageError('--layout can only be used with a DocBook document.')
  if (values.intermediate !== undefined && !docbook) throw new UsageError('--intermediate can only be used with a DocBook document.')
  if (values.stylesheet.length && !docbook) throw new UsageError('--stylesheet can only be used with a DocBook document.')
  if (values.layout !== undefined && (values.layout === '-' || resolve(values.layout) === resolve(output))) {
    throw new UsageError('--layout must be a file other than the output.')
  }
  if (values.intermediate !== undefined && (values.intermediate === '-' || [output, values.layout].some((other) => other !== undefined && resolve(other) === resolve(values.intermediate)))) {
    throw new UsageError('--intermediate must be a file other than the output and the layout.')
  }
  const options = {
    fop: docbook ? await readTools(values.tools) : undefined,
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
  if (values.layout === undefined && values.intermediate === undefined) return save(output, await publish(job, options))
  const { pdf, layout, intermediate } = await publishWithLayout(job, options)
  await save(output, pdf)
  if (values.layout !== undefined) await save(values.layout, Buffer.from(`${JSON.stringify(layout)}\n`))
  if (values.intermediate !== undefined) await save(values.intermediate, intermediate)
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
