/**
 * @file Checks a JSON job's authoring contract without starting a publishing engine or opening job resources.
 * Requires the checkout's locked development dependencies. A successful check does not establish publishability.
 * @example node examples/check-job.mjs examples/basic/job.json
 * @example node examples/check-job.mjs path/to/job.json --core
 */
import { readFileSync } from 'node:fs'
import Ajv from 'ajv/dist/2020.js'
import addFormats from 'ajv-formats'
import core from 'sheetfed/job.schema.json' with { type: 'json' }
import defaults from 'sheetfed/default-job.schema.json' with { type: 'json' }

/** Validates the command form before reading the job, keeping the example's two profiles explicit. */
const [file, option, ...extra] = process.argv.slice(2)
if (!file || (option !== undefined && option !== '--core') || extra.length) {
  console.error('Usage: node examples/check-job.mjs <job.json> [--core]')
  process.exitCode = 2
} else {
  try {
    /** Register both packaged schemas locally; formats are assertions and input data is never modified. */
    const ajv = new Ajv({ strict: true, allErrors: true })
    addFormats(ajv)
    ajv.addSchema(core, 'job.schema.json')
    const check = option === '--core' ? ajv.getSchema('job.schema.json') : ajv.compile(defaults)
    const valid = check(JSON.parse(readFileSync(file, 'utf8')))
    if (valid) console.log('Job matches the authoring schema. Publishing checks still apply.')
    else {
      console.error(ajv.errorsText(check.errors, { separator: '\n' }))
      process.exitCode = 2
    }
  } catch (error) {
    console.error(error.message)
    process.exitCode = 2
  }
}
