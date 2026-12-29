/** @file Validates the final PDF against an explicitly selected veraPDF archival profile. */
import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'

/** Runs the validator directly, without interpreting command-line arguments through a shell. */
const execute = promisify(execFile)

/**
 * Checks the exact delivered bytes using a private file and veraPDF's explicit profile and JSON report.
 * @param {Buffer} pdf Final PDF after all publishing changes and finishers.
 * @param {string} profile Requested PDF/A profile.
 * @param {object} options Trusted Java and veraPDF configuration.
 * @param {string} options.java Java executable.
 * @param {string[]} options.javaArguments Java runtime arguments.
 * @param {string} options.jar veraPDF Greenfield application jar.
 * @param {AbortSignal} [options.signal] Cancels the validator process.
 * @returns {Promise<void>} Resolves only when the selected profile reports a compliant PDF.
 * @throws {Error} If validation fails, the report is incomplete, or the input copy changes.
 */
export async function validatePdfA(pdf, profile, { java, javaArguments, jar, signal }) {
  const flavour = { 'PDF/A-1b': '1b', 'PDF/A-2b': '2b', 'PDF/A-3b': '3b' }[profile]
  if (!flavour) throw new Error(`Unsupported PDF/A profile: ${profile}.`)
  const folder = await mkdtemp(join(tmpdir(), 'sheetfed-pdfa-'))
  const file = join(folder, 'document.pdf')
  try {
    await writeFile(file, pdf, { signal })
    /** Isolate generated configuration from user defaults and concurrent validator processes. */
    const args = [...javaArguments, '-XX:-UsePerfData', `-Duser.home=${folder}`, `-Dapp.home=${folder}`, `-Dbasedir=${folder}`,
      '-cp', resolve(jar), 'org.verapdf.apps.GreenfieldCliWrapper', '--format', 'json', '--flavour', flavour,
      '--maxfailures', '1', file]
    let output
    try {
      const result = await execute(java, args, { signal, maxBuffer: 10 * 1024 * 1024, env: { ...process.env, LC_ALL: 'C.UTF-8', TZ: 'UTC' } })
      output = result.stdout
    } catch (error) {
      if (signal?.aborted) throw signal.reason
      throw new Error(`veraPDF could not validate ${profile}: ${error.stderr || error.message}`, { cause: error })
    }
    let report
    try { report = JSON.parse(output).report } catch (error) { throw new Error('veraPDF returned an invalid validation report.', { cause: error }) }
    const results = report?.jobs?.[0]?.validationResult
    const result = results?.[0]
    const summary = report?.batchSummary
    if (summary?.totalJobs !== 1 || report?.jobs?.length !== 1 || results?.length !== 1 ||
        result?.jobEndStatus !== 'normal' || result?.profileName !== `PDF/A-${flavour.toUpperCase()} validation profile` ||
        result?.compliant !== true || result?.details?.failedChecks !== 0 || summary?.validationSummary?.compliantPdfaCount !== 1 ||
        summary?.validationSummary?.nonCompliantPdfaCount !== 0 || summary?.validationSummary?.totalJobCount !== 1 ||
        summary?.validationSummary?.successfulJobCount !== 1 || summary?.validationSummary?.failedJobCount !== 0 ||
        summary?.outOfMemory !== 0 || summary?.veraExceptions !== 0 || summary?.failedEncryptedJobs !== 0 || summary?.failedParsingJobs !== 0) {
      const details = result?.details?.ruleSummaries?.map((rule) => rule.description).filter(Boolean).slice(0, 3).join('; ')
      throw new Error(`veraPDF did not confirm ${profile} conformance${details ? `: ${details}` : '.'}`)
    }
    if (!(await readFile(file)).equals(pdf)) throw new Error('veraPDF changed the PDF during validation.')
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
}
