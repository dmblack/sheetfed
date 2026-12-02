// Run this in the test image. Prints the tools and browsers that built and tested the binary.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'

const run = (command, ...args) => execFileSync(command, args).toString().trim()
const packages = ['chromium', 'chromium-headless-shell', 'fonts-dejavu-core', 'fonts-liberation', 'poppler-utils']

console.log(JSON.stringify({
  platform: `${process.platform}-${process.arch}`,
  node: { version: process.versions.node, sha256: createHash('sha256').update(readFileSync(process.execPath)).digest('hex') },
  nodeComponents: process.versions,
  esbuild: run('node_modules/.bin/esbuild', '--version'),
  strip: run('strip', '--version').split('\n')[0],
  testedWith: Object.fromEntries(packages.map((name) => [name, run('dpkg-query', '-W', '-f=${Version}', name)]))
}, null, 2))
