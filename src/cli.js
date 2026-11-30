#!/usr/bin/env node
import { randomUUID } from 'node:crypto'
import { readFile, rename, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import manifest from '../package.json' with { type: 'json' }
import { chromium } from './chromium.js'
import { JobError, MarkingError, publish } from './publish.js'

const HELP = `Usage: sheetfed <job.json> <output.pdf> --browser <path> [options]

Use - as the output to write the PDF to standard output. Messages go to standard error.

  --browser <path>   Chromium or chromium-headless-shell
  --finish <module>  Add a finisher. Repeat to add more; they run in order.
  --strict           Only allow markings listed in CLASSIFICATION and DLM
  --help, --version

Exit codes: 0 published, 1 failed, 2 invalid command or job, 3 marking refused,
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
        finish: { type: 'string', multiple: true, default: [] },
        strict: { type: 'boolean' },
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

// Finishers are code, so they come from the command line and never from the job file.
// require() also works in the compiled binary, where import() cannot load outside files.
function loadFinisher(file) {
  const path = resolve(file)
  const module = createRequire(path)(path)
  const finisher = module.default ?? module
  if (typeof finisher.run !== 'function') throw new UsageError(`${file} does not export a finisher.`)
  return finisher
}

// Write beside the target, then rename, so that a failed write never damages an existing PDF.
async function save(output, pdf) {
  if (output === '-') {
    return new Promise((done, fail) => process.stdout.write(pdf, (error) => (error ? fail(error) : done())))
  }
  const partial = `${output}.${randomUUID()}.partial`
  try {
    await writeFile(partial, pdf, { flag: 'wx', signal: stop.signal })
    await rename(partial, output)
  } finally {
    await rm(partial, { force: true })
  }
}

async function main() {
  const { values, positionals } = readArguments()
  if (values.help) return console.log(HELP)
  if (values.version) return console.log(manifest.version)
  if (positionals.length !== 2 || !values.browser) throw new UsageError(HELP)

  const [jobFile, output] = positionals
  const pdf = await publish(await readJob(jobFile), {
    browser: chromium(values.browser),
    root: dirname(jobFile),
    strict: values.strict,
    finishers: values.finish.map(loadFinisher),
    signal: stop.signal
  })
  await save(output, pdf)
}

main().catch((error) => {
  console.error(stoppedBy ? `Stopped by ${stoppedBy}.` : error.message)
  if (stoppedBy) process.exitCode = SIGNALS[stoppedBy]
  else if (error instanceof UsageError || error instanceof JobError) process.exitCode = 2
  else if (error instanceof MarkingError) process.exitCode = 3
  else process.exitCode = 1
})
