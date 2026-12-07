// Run this in the test image. Prints the Node, npm, tools, browsers and fonts that made and tested the package.
import { execFileSync, spawnSync } from 'node:child_process'

const run = (command, ...args) => execFileSync(command, args).toString().trim()
const packages = ['chromium', 'chromium-headless-shell', 'default-jre-headless', 'libsaxonhe-java', 'jing', 'fop', 'docbook-xsl-ns',
  'docbook5-xml', 'fonts-liberation', 'fonts-dejavu-core', 'fonts-dejavu-extra', 'fonts-freefont-ttf', 'poppler-utils']

console.log(JSON.stringify({
  node: process.versions.node,
  npm: run('npm', '--version'),
  // Java writes its version to standard error.
  java: spawnSync('java', ['-version']).stderr.toString().split('\n')[0].trim(),
  testedWith: Object.fromEntries(packages.map((name) => [name, run('dpkg-query', '-W', '-f=${Version}', name)]))
}, null, 2))
