/**
 * @file Exercises the actual required distribution gate, including failed, skipped and cancelled prerequisites.
 * @example node --test ci/release/check-gate.js
 * The gate remains inline in the workflow so its job needs neither a checkout nor permission to run project code.
 */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

/** Reads the final gate job from the workflow without adding a runtime YAML dependency to the publisher. */
const workflow = readFileSync(new URL('../../.github/workflows/distribution.yml', import.meta.url), 'utf8')
const job = workflow.match(/^  distribution-checks:\n((?:(?!^  [a-zA-Z0-9_-]+:)[\s\S])*)/m)?.[1]
assert.ok(job, 'The stable distribution-checks job must exist.')
const script = job.match(/^        run: \|\n((?:          .*\n|\n)*)/m)?.[1]
assert.ok(script, 'The distribution gate must expose its inline shell script to this regression check.')
const command = script.split('\n').map((line) => line.replace(/^          /, '')).join('\n')

/**
 * Runs the workflow's exact shell command with independently supplied prerequisite outcomes.
 * @param {string[]} results Build, Linux and Windows job results, in that order.
 * @returns {import('node:child_process').SpawnSyncReturns<string>} Captured gate exit status and diagnostics.
 */
function gate(results) {
  const [BUILD_RESULT, LINUX_RESULT, WINDOWS_RESULT] = results
  return spawnSync('bash', ['--noprofile', '--norc', '-e', '-o', 'pipefail', '-c', command], {
    encoding: 'utf8', env: { ...process.env, BUILD_RESULT, LINUX_RESULT, WINDOWS_RESULT }
  })
}

/** Guards scheduling and result bindings so the executable checks remain a required aggregate of all three jobs. */
test('distribution gate always runs after the build and both native platform checks', () => {
  assert.match(job, /^    name: distribution-checks$/m)
  assert.match(job, /^    needs: \[build, linux, windows\]$/m)
  assert.match(job, /^    if: \$\{\{\s*always\(\)\s*\}\}$/m)
  assert.match(job, /^    permissions: \{\}$/m)
  assert.doesNotMatch(job, /^\s+(?:-\s+)?uses:/m, 'The aggregate gate must not check out or run project code.')
  for (const [variable, prerequisite] of [['BUILD_RESULT', 'build'], ['LINUX_RESULT', 'linux'], ['WINDOWS_RESULT', 'windows']]) {
    assert.ok(job.includes(variable + ': ${{ needs.' + prerequisite + '.result }}'))
  }
})

/** Exhaustively checks every GitHub prerequisite-result combination, accepting only three successful jobs. */
test('distribution gate refuses every failed, skipped or cancelled prerequisite combination', () => {
  const results = ['success', 'failure', 'skipped', 'cancelled']
  for (const build of results) for (const linux of results) for (const windows of results) {
    const prerequisites = [build, linux, windows]
    const result = gate(prerequisites)
    assert.equal(result.error, undefined)
    const expected = prerequisites.every((value) => value === 'success') ? 0 : 1
    assert.equal(result.status, expected, `${prerequisites.join(', ')}: ${result.stderr}`)
  }
})

/** Empty or unexpected result strings must never turn a missing prerequisite into a passing required status. */
test('distribution gate refuses missing and unknown prerequisite results', () => {
  for (const invalid of ['', 'unknown']) for (const index of [0, 1, 2]) {
    const results = ['success', 'success', 'success']
    results[index] = invalid
    assert.equal(gate(results).status, 1)
  }
})
