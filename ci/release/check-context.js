/**
 * @file Tests release identity and dispatch guards without creating a tag, package or release.
 * @example node --test ci/release/check-context.js
 */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { releaseContext, rehearsalChangelog } from './context.js'

/** Returns isolated GitHub metadata for a branch rehearsal, with caller-specified overrides. */
const environment = (overrides = {}) => ({
  SHEETFED_REHEARSAL: 'true', GITHUB_EVENT_NAME: 'workflow_dispatch', GITHUB_REF: 'refs/heads/development',
  GITHUB_SHA: 'a'.repeat(40), GITHUB_REPOSITORY: 'dmblack/sheetfed', GITHUB_RUN_ID: '123', GITHUB_RUN_ATTEMPT: '2',
  ...overrides
})

/** The internal version and notes must identify the actual run and commit, without a release-like date version. */
test('a branch dispatch derives reproducible rehearsal identity and notes', () => {
  const context = releaseContext(environment())
  assert.equal(context.version, '0.0.0-rehearsal.123.2')
  assert.equal(context.kind, 'rehearsal')
  assert.equal(context.commit, 'a'.repeat(40))
  assert.equal(context.runUrl, 'https://github.com/dmblack/sheetfed/actions/runs/123/attempts/2')
  assert.equal(rehearsalChangelog(context), rehearsalChangelog(releaseContext(environment())))
  assert.match(rehearsalChangelog(context), /verification only/)
})

/** Neither a push nor a tag dispatch can enter the rehearsal path, and dispatch cannot enter the release path. */
test('event and ref combinations cannot switch between rehearsal and release', () => {
  for (const event of ['push', 'pull_request', 'workflow_call']) {
    assert.throws(() => releaseContext(environment({ GITHUB_EVENT_NAME: event })), /manual workflow dispatch/)
  }
  assert.throws(() => releaseContext(environment({ GITHUB_REF: 'refs/tags/2026.12.7' })), /branch ref/)
  assert.throws(() => releaseContext(environment({ SHEETFED_REHEARSAL: 'false' })), /tag push/)
  assert.throws(() => releaseContext(environment({ SHEETFED_REHEARSAL: 'false', GITHUB_EVENT_NAME: 'push' })), /tag ref/)
  assert.throws(() => releaseContext(environment({ SHEETFED_REHEARSAL: 'maybe' })), /explicit rehearsal/)
})

/** Release mode preserves tag identity for the separate real-date and main-ancestry checks. */
test('only a version tag push supplies a release version', () => {
  const context = releaseContext(environment({ SHEETFED_REHEARSAL: 'false', GITHUB_EVENT_NAME: 'push', GITHUB_REF: 'refs/tags/2026.12.7-rc.1' }))
  assert.equal(context.kind, 'release')
  assert.equal(context.version, '2026.12.7-rc.1')
  assert.throws(() => rehearsalChangelog(context), /only valid for a rehearsal/)
  assert.throws(() => releaseContext(environment({ SHEETFED_REHEARSAL: 'false', GITHUB_EVENT_NAME: 'push', GITHUB_REF: 'refs/tags/0.0.0-rehearsal.1.1' })), /invalid/)
})

/** Missing or malformed workflow metadata cannot enter artifact manifests or output records. */
test('source and run identity must be complete and well formed', () => {
  for (const [key, value] of [
    ['GITHUB_SHA', 'abc'], ['GITHUB_REPOSITORY', '../repo'], ['GITHUB_RUN_ID', '0'],
    ['GITHUB_RUN_ATTEMPT', '01'], ['GITHUB_RUN_ID', '123\nversion=injected']
  ]) assert.throws(() => releaseContext(environment({ [key]: value })))
})

/** The actual workflow command must replace workspace notes and preserve canonical identity for later assembly. */
test('preparation writes the internal version, context and reproducible notes to workflow files', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'sheetfed-context-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const output = join(root, 'output')
  writeFileSync(join(root, 'CHANGELOG.md'), '# Existing release notes\n')
  const env = { ...process.env, ...environment(), GITHUB_OUTPUT: output }
  const result = spawnSync(process.execPath, [join(import.meta.dirname, 'context.js')], { cwd: root, env, encoding: 'utf8' })
  assert.equal(result.status, 0, result.stderr)
  const context = JSON.parse(readFileSync(join(root, 'release-context.json')))
  assert.deepEqual(context, releaseContext(env))
  assert.equal(readFileSync(output, 'utf8'), 'version=0.0.0-rehearsal.123.2\n')
  assert.equal(readFileSync(join(root, 'CHANGELOG.md'), 'utf8'), rehearsalChangelog(context))
})
