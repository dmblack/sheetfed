/** @file Tests command finishers against real child processes, including final validation and refusal cleanup. */
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { dirname } from 'node:path'
import { test } from 'node:test'
import { external, validation } from '../examples/finishers/command.js'

/** A recognizable byte fixture tests artifact identity independently of any PDF validation standard. */
const PDF = Buffer.from('%PDF-1.4\nFinisher test fixture.\n')

/**
 * Supplies a stopped-work signal and a reader that command finishers must not need.
 * @returns {object} Direct invocation arguments shared by the tests.
 */
function context() {
  return {
    job: { target: { type: 'pdf' } },
    /** A command works only on its staged PDF, without reading job resources. */
    read() { throw new Error('A command finisher unexpectedly read a job resource.') },
    signal: new AbortController().signal
  }
}

/** Checks that a successful read-only validator sees the exact final bytes and preserves artifact identity. */
test('a validating finisher checks its input and returns identical bytes', async () => {
  const { job, read, signal } = context()
  let staged
  const finisher = validation({
    name: 'final-check',
    /** A real process compares the complete staged artifact with the caller's expected bytes. */
    command(input, supplied) {
      staged = input
      assert.deepEqual(supplied, job)
      return [process.execPath, '-e', `/** Compare the staged artifact without changing it. */
        const fs = require('node:fs'); const assert = require('node:assert/strict');
        assert.deepEqual(fs.readFileSync(process.argv[1]), Buffer.from(process.argv[2], 'base64'));`, input, PDF.toString('base64')]
    }
  })
  assert.strictEqual(await finisher.run(PDF, job, read, signal), PDF)
  assert.deepEqual(finisher.handles, [])
  assert.equal(existsSync(dirname(staged)), false)
})

/** Refuses a successful command that repaired or otherwise changed the copy it inspected. */
test('a validating finisher refuses a tool that changes its input', async () => {
  const { job, read, signal } = context()
  let staged
  const finisher = validation({
    name: 'repairing-check',
    /** Changes only the private copy, which must invalidate the claimed validation result. */
    command(input) {
      staged = input
      return [process.execPath, '-e', '/** Simulate an unsuitable repairing validator. */ require("node:fs").writeFileSync(process.argv[1], "Changed.")', input]
    }
  })
  await assert.rejects(finisher.run(PDF, job, read, signal), /Validator "repairing-check" changed its input PDF/)
  assert.equal(existsSync(dirname(staged)), false)
})

/** Preserves diagnostic output and removes staging files when a tool refuses the PDF. */
test('validation failure rejects the job and cleans temporary files', async () => {
  const { job, read, signal } = context()
  let staged
  const finisher = validation({
    name: 'refusing-check',
    /** An explicit refusal stands in for any caller-defined validation failure. */
    command(input) {
      staged = input
      return [process.execPath, '-e', '/** Refuse a failed caller-defined check. */ process.stderr.write("Requested check failed."); process.exitCode = 7', input]
    }
  })
  await assert.rejects(finisher.run(PDF, job, read, signal),
    (error) => error.code === 7 && /Requested check failed/.test(error.stderr))
  assert.equal(existsSync(dirname(staged)), false)
})

/** Exercises conversion followed by final validation, so the check covers the transformed artifact. */
test('a final validating finisher receives the converter output', async () => {
  const { job, read, signal } = context()
  const converter = external({
    name: 'example-conversion',
    handles: ['example'],
    /** A real process changes the artifact and writes the converter's output file. */
    command(input, output) {
      return [process.execPath, '-e', `/** Produce the transformed PDF fixture. */ const fs = require('node:fs');
        fs.writeFileSync(process.argv[2], Buffer.concat([fs.readFileSync(process.argv[1]), Buffer.from('Converted.')]));`, input, output]
    }
  })
  const check = validation({
    name: 'check-converted-result',
    /** Refuses unless the final artifact contains the converter's change. */
    command(input) {
      return [process.execPath, '-e', `/** Check the preceding converter's output. */ const assert = require('node:assert/strict');
        assert.match(require('node:fs').readFileSync(process.argv[1], 'utf8'), /Converted\\.$/);`, input]
    }
  })
  const converted = await converter.run(PDF, job, read, signal)
  assert.notDeepEqual(converted, PDF)
  assert.deepEqual(converter.handles, ['example'])
  assert.strictEqual(await check.run(converted, job, read, signal), converted)
})

/** A cancelled job must not start a validator command. */
test('an already cancelled validation does not start its command', async () => {
  const { job, read } = context()
  const controller = new AbortController()
  controller.abort(new Error('Stopped before validation.'))
  let started = false
  const finisher = validation({
    name: 'stopped-check',
    /** Records whether cancellation incorrectly allowed command construction. */
    command() { started = true; return [process.execPath, '-e', '/** A command that must never start. */ process.exitCode = 0'] }
  })
  await assert.rejects(finisher.run(PDF, job, read, controller.signal), { name: 'AbortError' })
  assert.equal(started, false)
})
