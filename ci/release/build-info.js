/** @file Records the versions of the tools, browsers and fonts that made and tested the package. */
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

/** Runs a version probe and returns its trimmed standard output. */
const run = (command, ...args) => execFileSync(command, args).toString().trim()
const packages = ['chromium', 'chromium-headless-shell', 'default-jre-headless', 'libsaxonhe-java', 'jing', 'fop', 'docbook-xsl-ns',
  'docbook5-xml', 'fonts-liberation', 'fonts-dejavu-core', 'fonts-dejavu-extra', 'fonts-freefont-ttf', 'poppler-utils']

/**
 * Reads the version from the exact veraPDF JAR used by the integration tests, in a private configuration directory.
 * @returns {string} The version reported by veraPDF's CLI.
 * @throws {Error} If the JAR is unspecified, the probe fails, or its version is unrecognizable.
 */
function veraPdfVersion() {
  const jar = process.env.VERAPDF_JAR
  if (!jar) throw new Error('VERAPDF_JAR must identify the veraPDF JAR used by the tests.')
  const folder = mkdtempSync(join(tmpdir(), 'sheetfed-verapdf-version-'))
  try {
    const output = run('java', `-Duser.home=${folder}`, `-Dapp.home=${folder}`, `-Dbasedir=${folder}`,
      '-cp', resolve(jar), 'org.verapdf.apps.GreenfieldCliWrapper', '--version')
    const version = /^veraPDF (\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?)(?:\r?\n|$)/.exec(output)?.[1]
    if (!version) throw new Error('veraPDF did not report a recognizable version.')
    return version
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
}

console.log(JSON.stringify({
  node: process.versions.node,
  npm: run('npm', '--version'),
  // Java writes its version to standard error.
  java: spawnSync('java', ['-version']).stderr.toString().split('\n')[0].trim(),
  testedWith: { ...Object.fromEntries(packages.map((name) => [name, run('dpkg-query', '-W', '-f=${Version}', name)])),
    veraPDF: veraPdfVersion() }
}, null, 2))
