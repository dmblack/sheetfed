// Checks how the DocBook tools are read and run. No tools are needed: Node stands in for them.
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { after, before, test } from 'node:test'
import { fop, readToolsFile } from '../src/fop.js'

let root
before(() => { root = mkdtempSync(join(tmpdir(), 'sheetfed-tools-test-')) })
after(() => root && rmSync(root, { recursive: true, force: true }))

const PATHS = { saxon: 'saxon.jar', jing: 'jing.jar', fop: 'fop.jar', docbookXsl: 'xsl', docbookRng: 'docbook.rng' }

test('paths in a tools file that start with ./ or ../ are relative to its folder, and others are kept', async () => {
  const folder = join(root, 'bundle', 'tools')
  mkdirSync(folder, { recursive: true })
  const file = join(folder, 'tools.json')
  writeFileSync(file, JSON.stringify({
    java: '../java/bin/java', saxon: './saxon/saxon.jar', jing: './jing/jing.jar', fop: '/opt/fop/fop.jar', docbookXsl: './docbook-xsl',
    docbookRng: 'docbook.rng', fonts: [{ family: 'Serif', path: './fonts/serif.ttf' }, { family: 'Sans', path: '/fonts/sans.ttf', weight: 'bold' }]
  }))
  const tools = await readToolsFile(file)
  assert.equal(tools.stylesheet, join(folder, 'docbook-xsl', 'fo', 'docbook.xsl'))
  assert.deepEqual(tools.fonts, [
    { family: 'Serif', path: join(folder, 'fonts', 'serif.ttf'), weight: '400', style: 'normal' },
    { family: 'Sans', path: '/fonts/sans.ttf', weight: '700', style: 'normal' }
  ])

  // Settings replace the file's, as they are given.
  const other = await readToolsFile(file, { fonts: [] })
  assert.deepEqual(other.fonts, [])
})

test('a tools file that cannot be read, or is not an object, is refused', async () => {
  await assert.rejects(readToolsFile(join(root, 'missing.json')), { code: 'ENOENT' })
  writeFileSync(join(root, 'list.json'), '[]')
  await assert.rejects(readToolsFile(join(root, 'list.json')), /The FOP tools must be an object/)
  writeFileSync(join(root, 'bad.json'), '{')
  await assert.rejects(readToolsFile(join(root, 'bad.json')), SyntaxError)
  writeFileSync(join(root, 'partial.json'), '{ "fop": "./fop.jar" }')
  await assert.rejects(readToolsFile(join(root, 'partial.json')), /The FOP tools need a path for saxon/)
})

test('a jar runs with the tools\' Java, and a failure names the jar', async () => {
  // Node stands in for Java, and refuses Java's settings, so FOP's jar "fails".
  const tools = fop({ ...PATHS, java: process.execPath, fop: join(root, 'fop.jar') })
  await assert.rejects(tools.layout('in.fo', 'config.xml', 'out.if'), (error) =>
    error.message.startsWith(`${join(root, 'fop.jar')} failed:\n`) && /-Djava\.awt\.headless=true/.test(error.message))
})

test('a tool\'s messages are read with either kind of line ending', async () => {
  // Node runs as the Jing command, with the "schema" as its script, so it prints Windows line endings and fails.
  const script = join(root, 'crlf.js')
  writeFileSync(script, 'process.stdout.write("first problem\\r\\nsecond problem\\r\\n"); process.exitCode = 1')
  const tools = fop({ ...PATHS, jing: process.execPath, docbookRng: resolve(script) })
  assert.deepEqual(await tools.validate('document.xml'), ['first problem', 'second problem'])
})
