/**
 * @file Derives release identity from GitHub's event, and writes temporary rehearsal notes before packaging.
 * @example SHEETFED_REHEARSAL=true node ci/release/context.js
 */
import assert from 'node:assert/strict'
import { appendFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

/**
 * Returns canonical run identity, refusing a release outside a tag push or a rehearsal outside a branch dispatch.
 * @param {NodeJS.ProcessEnv} env GitHub-provided event metadata and the caller's explicit rehearsal switch.
 * @returns {object} Version, source identity and run identifiers used throughout artifact assembly.
 */
export function releaseContext(env = process.env) {
  assert.ok(['true', 'false'].includes(env.SHEETFED_REHEARSAL), 'An explicit rehearsal mode is required.')
  const rehearsal = env.SHEETFED_REHEARSAL === 'true'
  assert.match(env.GITHUB_SHA ?? '', /^[0-9a-f]{40}$/, 'A full source commit is required.')
  assert.match(env.GITHUB_REPOSITORY ?? '', /^[A-Za-z0-9][A-Za-z0-9_.-]*\/[A-Za-z0-9][A-Za-z0-9_.-]*$/, 'A repository identity is required.')
  assert.match(env.GITHUB_RUN_ID ?? '', /^[1-9]\d*$/, 'A numeric workflow run ID is required.')
  assert.match(env.GITHUB_RUN_ATTEMPT ?? '', /^[1-9]\d*$/, 'A numeric workflow attempt is required.')
  if (rehearsal) {
    assert.equal(env.GITHUB_EVENT_NAME, 'workflow_dispatch', 'Rehearsals require a manual workflow dispatch.')
    assert.match(env.GITHUB_REF ?? '', /^refs\/heads\/\S+$/, 'Rehearsals require a branch ref.')
  } else {
    assert.equal(env.GITHUB_EVENT_NAME, 'push', 'Releases require a tag push.')
    assert.ok(env.GITHUB_REF?.startsWith('refs/tags/'), 'Releases require a tag ref.')
  }
  const version = rehearsal
    ? `0.0.0-rehearsal.${env.GITHUB_RUN_ID}.${env.GITHUB_RUN_ATTEMPT}`
    : env.GITHUB_REF.slice('refs/tags/'.length)
  // Tag date and main-ancestry validation remain mandatory in check-tag.sh before any release build.
  if (!rehearsal) assert.match(version, /^20\d{2}\.(?:1[0-2]|[1-9])\.(?:3[01]|[12]\d|[1-9])(?:-[a-z]+\.[1-9]\d*)?$/,
    'The release version is invalid.')
  return {
    kind: rehearsal ? 'rehearsal' : 'release', version, commit: env.GITHUB_SHA,
    sourceRef: env.GITHUB_REF, repository: env.GITHUB_REPOSITORY,
    runId: env.GITHUB_RUN_ID, runAttempt: env.GITHUB_RUN_ATTEMPT,
    runUrl: `https://github.com/${env.GITHUB_REPOSITORY}/actions/runs/${env.GITHUB_RUN_ID}/attempts/${env.GITHUB_RUN_ATTEMPT}`
  }
}

/**
 * Returns deterministic notes embedded in the tested rehearsal package; these never become a source commit.
 * @param {object} context Canonical identity returned by releaseContext.
 * @returns {string} Complete temporary CHANGELOG.md contents.
 */
export function rehearsalChangelog(context) {
  assert.equal(context.kind, 'rehearsal', 'Temporary notes are only valid for a rehearsal.')
  return `# Changelog\n\n## ${context.version} (rehearsal)\n\n` +
    `Release process rehearsal. These artifacts are for verification only.\n\n` +
    `Source: ${context.repository}@${context.commit} (${context.sourceRef}).\n\n` +
    `Run: ${context.runUrl}\n`
}

/** Writes run metadata and, only for a rehearsal, temporary notes before the test image copies the checkout. */
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const context = releaseContext()
  writeFileSync('release-context.json', `${JSON.stringify(context, null, 2)}\n`, { flag: 'wx' })
  if (context.kind === 'rehearsal') writeFileSync('CHANGELOG.md', rehearsalChangelog(context))
  appendFileSync(process.env.GITHUB_OUTPUT, `version=${context.version}\n`)
}
