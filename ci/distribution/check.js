#!/usr/bin/env node
// Checks an unpacked self-contained distribution on the computer it runs on: its launcher, with nothing else, gives
// its version and publishes a DocBook job with its layout, glyphs and resources, with every font from the
// distribution embedded.
//
//   node ci/distribution/check.js <unpacked distribution folder>
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const folder = resolve(process.argv[2] ?? '')
const windows = process.platform === 'win32'
const launcher = join(folder, 'bin', windows ? 'sheetfed.cmd' : 'sheetfed')
const { version } = JSON.parse(readFileSync(join(folder, 'app', 'package.json'), 'utf8'))
const root = mkdtempSync(join(tmpdir(), 'sheetfed-distribution-'))

// Only the launcher's own settings: no tools or browser from this computer.
const { SHEETFED_TOOLS, NODE_OPTIONS, ...env } = process.env
function sheetfed(...args) {
  // Windows runs .cmd files only through its command interpreter.
  const result = windows
    ? spawnSync('cmd.exe', ['/d', '/s', '/c', `"${[launcher, ...args].map((arg) => `"${arg}"`).join(' ')}"`], { env, windowsVerbatimArguments: true })
    : spawnSync(launcher, args, { env })
  if (result.error) throw result.error
  return { code: result.status, out: result.stdout.toString(), err: result.stderr.toString() }
}

try {
  const shown = sheetfed('--version')
  assert.equal(shown.code, 0, shown.err)
  assert.equal(shown.out.trim(), version.startsWith('0.0.0-development') ? 'development' : version)

  writeFileSync(join(root, 'document.xml'), `<?xml version="1.0" encoding="UTF-8"?>
<article xmlns="http://docbook.org/ns/docbook" version="5.0" xml:lang="en"><title>A distribution check</title>
<section xml:id="first"><title>First</title><para>Plain, <emphasis>italic</emphasis>, <emphasis role="bold">bold</emphasis> and <code>code</code>, an arrow → and a check mark ✓.<footnote><para>A note.</para></footnote></para></section>
<section xml:id="second"><title>Second</title><para>See <xref linkend="first"/>.</para></section></article>`)
  writeFileSync(join(root, 'job.json'), JSON.stringify({
    document: 'document.xml', page: { size: 'A4', margins: '20mm', numbers: true },
    markings: { classification: 'OFFICIAL' }, target: { type: 'pdf', date: '2026-12-05T00:00:00Z' }
  }))
  const published = sheetfed(join(root, 'job.json'), join(root, 'out.pdf'), '--layout', join(root, 'layout.json'),
    '--glyphs', join(root, 'glyphs.json'), '--resources', join(root, 'resources'))
  assert.equal(published.code, 0, published.err)
  assert.equal(readFileSync(join(root, 'out.pdf')).subarray(0, 5).toString(), '%PDF-')
  const layout = JSON.parse(readFileSync(join(root, 'layout.json'), 'utf8'))
  for (const id of ['first', 'second']) assert.ok(JSON.stringify(layout.regions).includes(`"${id}"`), `The layout has no region for ${id}`)
  JSON.parse(readFileSync(join(root, 'glyphs.json'), 'utf8'))
  // Every font that the pages use is one of the distribution's font files.
  const { fonts } = JSON.parse(readFileSync(join(root, 'resources', 'resources.json'), 'utf8'))
  const tools = JSON.parse(readFileSync(join(folder, 'tools', 'tools.json'), 'utf8'))
  const own = new Set(tools.fonts.map(({ path }) => createHash('sha256').update(readFileSync(join(folder, 'tools', path))).digest('hex')))
  for (const font of fonts) assert.ok(own.has(font.sha256), `${font.id} is not one of the distribution's fonts`)
  assert.equal(readdirSync(join(root, 'resources', 'fonts')).length, fonts.length)
  assert.ok(fonts.some(({ family }) => family === 'DejaVu Sans'), 'The check mark should be printed in DejaVu Sans')
  console.log(`${folder}: version ${version}, published ${layout.pages.length} page(s) with ${fonts.map(({ id }) => id).join('; ')}`)
} finally {
  rmSync(root, { recursive: true, force: true })
}
