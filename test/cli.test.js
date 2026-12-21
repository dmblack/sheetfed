/**
 * @file Tests the real CLI. SHEETFED selects an installed executable; SHEETFED_MODULE selects packaged JS
 * run by the current Node, so Windows distribution tests can use their bundled runtime without a shell.
 */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { spawn } from 'node:child_process'
import { chmodSync, existsSync, linkSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve, sep } from 'node:path'
import { after, before, test } from 'node:test'
import { readPdf } from '../src/pdf.js'

const browser = process.env.BROWSER
const [command, ...prefix] = process.env.SHEETFED
  ? [resolve(process.env.SHEETFED)] : [process.execPath, process.env.SHEETFED_MODULE
    ? resolve(process.env.SHEETFED_MODULE) : resolve(import.meta.dirname, '../src/cli.js')]
let root
let temp
before(() => {
  assert.ok(browser, 'Set BROWSER to a Chromium executable.')
  root = mkdtempSync(join(tmpdir(), 'cli-test-'))
  temp = join(root, 'tmp-') // A private temp folder makes leftover browser profiles easy to find.
  temp = mkdtempSync(temp)
})
after(() => root && rmSync(root, { recursive: true, force: true }))

const path = (name) => join(root, name)
function job(extra = {}) {
  writeFileSync(path('document.html'), '<!doctype html><title>T</title><p>x')
  writeFileSync(path('job.json'), JSON.stringify({ document: 'document.html', target: { type: 'pdf' }, ...extra }))
  return path('job.json')
}
function start(args, env = {}) {
  const { STRICT_MARKINGS, CLASSIFICATION, DLM, SHEETFED_TOOLS, ...clean } = process.env
  const child = spawn(command, [...prefix, ...args], { env: { ...clean, TMPDIR: temp, TMP: temp, TEMP: temp, ...env } })
  const out = []
  let err = ''
  child.stdout.on('data', (data) => out.push(data))
  child.stderr.on('data', (data) => (err += data))
  const done = new Promise((finish) => child.on('close', (code) => finish({ code, out: Buffer.concat(out), err })))
  return { child, done }
}
const run = (args, env) => start(args, env).done

/**
 * Copies the configured real tools into a portable temporary CLI fixture with explicit caller overrides.
 * @param {object} [settings] Overrides, such as heap values or a controlled validation command.
 * @returns {object} Serializable tools configuration with file-relative paths resolved against the original file.
 */
function configuredTools(settings = {}) {
  const file = resolve(process.env.FOP_TOOLS)
  const configured = JSON.parse(readFileSync(file, 'utf8'))
  /** Preserve PATH commands and absolute paths while resolving movable distribution resources. */
  const local = (value) => typeof value === 'string' && /^\.\.?\//.test(value) ? resolve(dirname(file), value) : value
  const paths = Object.fromEntries(Object.entries(configured).map(([key, value]) => [key, key === 'fonts'
    ? value.map((font) => ({ ...font, path: local(font.path) })) : local(value)]))
  return { ...paths, ...settings }
}

test('each kind of failure has its own exit code and leaves no PDF', async () => {
  const output = path('none.pdf')
  const args = (file) => [file, output, '--browser', browser]
  const marked = { markings: { classification: 'SECRET' }, page: { margins: '20mm' } }
  writeFileSync(path('bad.json'), '{bad')
  assert.equal((await run([])).code, 2)
  assert.equal((await run(['--nope'])).code, 2)
  assert.equal((await run(args(path('missing.json')))).code, 2)
  assert.equal((await run(args(path('bad.json')))).code, 2)
  assert.equal((await run(args(job({ marking: {} })))).code, 2)
  assert.equal((await run(args(job({ target: { type: 'pdf', attachments: [{ name: 'a', source: 'a' }] } })))).code, 2)
  assert.equal((await run(args(job(marked)), { STRICT_MARKINGS: '1' })).code, 3)
  assert.equal((await run([...args(job(marked)), '--strict'])).code, 3)
  assert.equal((await run([job(), output, '--browser', '/does/not/exist'])).code, 1)
  assert.equal(existsSync(output), false)
})

// It publishes twice, so it can take longer than other tests when every test runs at once.
test('a DocBook job needs --tools, and is published with them', { timeout: 90_000 }, async () => {
  assert.ok(process.env.FOP_TOOLS, 'Set FOP_TOOLS to a JSON file with the paths of the DocBook tools.')
  /** A draft status on its own keeps the default final output. */
  const article = '<?xml version="1.0" encoding="UTF-8"?><article xmlns="http://docbook.org/ns/docbook" version="5.0" status="draft"><title>T</title><para>From DocBook.</para></article>'
  writeFileSync(path('article.xml'), article)
  writeFileSync(path('docbook.json'), JSON.stringify({ document: 'article.xml', markings: { classification: 'OFFICIAL' }, page: { margins: '20mm' }, target: { type: 'pdf' } }))
  const without = await run([path('docbook.json'), path('docbook.pdf'), '--browser', browser])
  assert.equal(without.code, 2)
  assert.match(without.err, /article\.xml is DocBook, so --tools is required/)
  writeFileSync(path('tools.json'), '{"fop": "/usr/bin/fop"}')
  const missing = await run([path('docbook.json'), path('docbook.pdf'), '--tools', path('tools.json')])
  assert.deepEqual([missing.code, missing.err.trim()], [2, `${path('tools.json')}: The FOP tools need a path for saxon.`])
  // SHEETFED_TOOLS gives the tools when --tools does not, as a self-contained distribution's launcher sets it.
  const published = await run([path('docbook.json'), '-'], { SHEETFED_TOOLS: resolve(process.env.FOP_TOOLS) })
  assert.equal(published.code, 0, published.err)
  assert.equal(published.out.subarray(0, 5).toString(), '%PDF-')
  assert.equal(existsSync(path('docbook.pdf')), false)
  assert.equal(readPdf(published.out).readItems(0).some(({ kind }) => kind === 'image'), false)
  /** Select a SAMPLE watermark for a final article and inspect the exported resource. */
  writeFileSync(path('article.xml'), article.replace('status="draft"', 'status="final"'))
  const jobWithWatermark = JSON.parse(readFileSync(path('docbook.json'), 'utf8'))
  jobWithWatermark.watermark = 'SAMPLE'
  writeFileSync(path('docbook.json'), JSON.stringify(jobWithWatermark))
  /** The normal CLI tools file can request heap flags for these same publishing stages. */
  writeFileSync(path('heap-tools.json'), JSON.stringify(configuredTools({ javaInitialHeapMb: 64, javaMaxHeapMb: 512 })))
  const tools = ['--tools', path('heap-tools.json')]
  const laidOut = await run([path('docbook.json'), path('docbook.pdf'), ...tools, '--layout', path('layout.json'), '--intermediate', path('pages.if'),
    '--glyphs', path('glyphs.json'), '--resources', path('resources')])
  assert.equal(laidOut.code, 0, laidOut.err)
  const { pages, regions } = JSON.parse(readFileSync(path('layout.json'), 'utf8'))
  const intermediate = readFileSync(path('pages.if'), 'utf8')
  assert.match(intermediate, /<document xmlns="http:\/\/xmlgraphics\.apache\.org\/fop\/intermediate"[^]*<page /)
  assert.deepEqual([pages.length, pages[0].marking, regions], [1, null, []])
  // A glyph for each character of each text of the intermediate format, and the fonts that the text is printed in.
  const glyphs = JSON.parse(readFileSync(path('glyphs.json'), 'utf8')).pages
  const texts = [...intermediate.matchAll(/<text [^>]*>([^<]*)<\/text>/g)].map(([, text]) => text)
  assert.deepEqual(glyphs[0].map((text) => text.length), texts.map((text) => [...text].length))
  const resources = JSON.parse(readFileSync(path('resources/resources.json'), 'utf8'))
  assert.equal(resources.images.length, 1)
  const [watermark] = resources.images
  assert.equal(watermark.id, 'sheetfed-sample.png')
  assert.equal(watermark.mediaType, 'image/png')
  assert.equal(watermark.file, `images/${watermark.sha256}.png`)
  assert.match(intermediate, /<image [^>]*xlink:href="sheetfed-sample\.png"/)
  assert.equal(createHash('sha256').update(readFileSync(path(`resources/${watermark.file}`))).digest('hex'), watermark.sha256)
  assert.ok(resources.fonts.some(({ id }) => id === 'Liberation Serif,normal,400'))
  for (const font of resources.fonts) {
    assert.equal(font.file, `fonts/${font.sha256}.ttf`)
    assert.equal(createHash('sha256').update(readFileSync(path(`resources/${font.file}`))).digest('hex'), font.sha256)
  }
  const same = await run([path('docbook.json'), path('docbook.pdf'), ...tools, '--layout', path('docbook.pdf')])
  assert.deepEqual([same.code, same.err.trim()], [2, '--layout must be a file of its own, not - or another output.'])
  const sameAsLayout = await run([path('docbook.json'), path('docbook.pdf'), ...tools, '--layout', path('layout.json'), '--intermediate', path('layout.json')])
  assert.deepEqual([sameAsLayout.code, sameAsLayout.err.trim()], [2, '--intermediate must be a file of its own, not - or another output.'])
  const around = await run([path('docbook.json'), path('docbook.pdf'), ...tools, '--resources', path('')])
  assert.deepEqual([around.code, around.err.trim()], [2, '--resources must be a folder of its own, not - or another output or a folder with one in it.'])
})

/**
 * Creates an isolated DocBook job and a directory alias usable without Windows symlink privileges.
 * @param {import('node:test').TestContext} t Owning test, which removes all generated files after completion.
 * @returns {{folder: string, actual: string, alias: string, job: string, tools: string[]}} Private CLI fixture.
 */
function outputFixture(t) {
  const folder = mkdtempSync(join(root, 'output-paths-'))
  t.after(() => rmSync(folder, { recursive: true, force: true }))
  const actual = join(folder, 'actual outputs')
  const alias = join(folder, 'aliased outputs')
  mkdirSync(actual)
  symlinkSync(actual, alias, process.platform === 'win32' ? 'junction' : 'dir')
  writeFileSync(join(folder, 'document.xml'), '<article xmlns="http://docbook.org/ns/docbook" version="5.0"><title>Output paths</title><para>Independent outputs.</para></article>')
  const job = join(folder, 'job.json')
  writeFileSync(job, JSON.stringify({ document: 'document.xml', target: { type: 'pdf' } }))
  return { folder, actual, alias, job, tools: ['--tools', resolve(process.env.FOP_TOOLS)] }
}

/** Real directory aliases must be rejected before a previously saved PDF or any layout output can change. */
test('refuses aliased PDF and layout destinations before writing either file', async (t) => {
  const f = outputFixture(t)
  const output = join(f.actual, 'result.pdf')
  const original = Buffer.from('EXISTING PDF MUST SURVIVE')
  writeFileSync(output, original)
  const rejected = await run([f.job, output, ...f.tools, '--layout', join(f.alias, 'result.pdf')])
  assert.deepEqual([rejected.code, rejected.err.trim()], [2, '--layout must be a file of its own, not - or another output.'])
  assert.ok(readFileSync(output).equals(original))
  const missing = join(f.actual, 'new.pdf')
  const unborn = await run([f.job, missing, ...f.tools, '--layout', join(f.alias, 'new.pdf')])
  assert.equal(unborn.code, 2, unborn.err)
  assert.equal(existsSync(missing), false)
  assert.deepEqual(readdirSync(f.actual), ['result.pdf'])
})

/** Parent segments after aliases must follow the same filesystem semantics as the eventual output writes. */
test('refuses output aliases containing parent-directory segments before writing', async (t) => {
  const f = outputFixture(t)
  const nested = join(f.actual, 'deep', 'child')
  const alias = join(f.folder, 'nested alias')
  mkdirSync(nested, { recursive: true })
  symlinkSync(nested, alias, process.platform === 'win32' ? 'junction' : 'dir')
  const parent = `${alias}${sep}..`
  const output = join(realpathSync.native(parent), 'result.pdf')
  const original = Buffer.from('EXISTING PDF MUST SURVIVE')
  writeFileSync(output, original)
  const result = await run([f.job, output, ...f.tools, '--layout', `${parent}${sep}result.pdf`])
  assert.deepEqual([result.code, result.err.trim()], [2, '--layout must be a file of its own, not - or another output.'])
  const resources = await run([f.job, output, ...f.tools, '--resources', parent])
  assert.deepEqual([resources.code, resources.err.trim()], [2, '--resources must be a folder of its own, not - or another output or a folder with one in it.'])
  assert.ok(readFileSync(output).equals(original))
})

/** Auxiliary files and resource directories use the same physical-directory checks as the main PDF. */
test('refuses aliased auxiliary outputs and resource-directory containment', async (t) => {
  const f = outputFixture(t)
  const output = join(f.actual, 'result.pdf')
  const layout = join(f.actual, 'layout.json')
  const original = Buffer.from('EXISTING LAYOUT MUST SURVIVE')
  writeFileSync(layout, original)
  const duplicate = await run([f.job, output, ...f.tools, '--layout', layout, '--intermediate', join(f.alias, 'layout.json')])
  assert.deepEqual([duplicate.code, duplicate.err.trim()], [2, '--intermediate must be a file of its own, not - or another output.'])
  const around = await run([f.job, output, ...f.tools, '--resources', f.alias])
  assert.deepEqual([around.code, around.err.trim()], [2, '--resources must be a folder of its own, not - or another output or a folder with one in it.'])
  const resources = join(f.actual, 'new resources')
  const nested = await run([f.job, join(resources, 'result.pdf'), ...f.tools, '--resources', join(f.alias, 'new resources')])
  assert.equal(nested.code, 2, nested.err)
  assert.ok(readFileSync(layout).equals(original))
  assert.equal(existsSync(output), false)
  assert.equal(existsSync(resources), false)
})

/** Independent rename destinations remain valid even if their existing files are hardlinks to one inode. */
test('publishes independent output names through directory aliases and replaces hardlinks independently', { timeout: 120_000 }, async (t) => {
  const f = outputFixture(t)
  const output = join(f.actual, 'resources-old.pdf')
  const layout = join(f.alias, 'layout.json')
  writeFileSync(output, 'OLD SHARED CONTENT')
  linkSync(output, layout)
  const result = await run([f.job, output, ...f.tools, '--layout', layout, '--resources', join(f.alias, 'resources')])
  assert.equal(result.code, 0, result.err)
  assert.equal(readFileSync(output).subarray(0, 5).toString(), '%PDF-')
  assert.equal(JSON.parse(readFileSync(layout, 'utf8')).pages.length, 1)
  assert.ok(JSON.parse(readFileSync(join(f.actual, 'resources/resources.json'), 'utf8')).fonts.length > 0)
})

/** Replacing a final file symlink is independent of writing its target, as required by the CLI's atomic save. */
test('replaces a final output symlink without treating its target as the same output', { skip: process.platform === 'win32', timeout: 120_000 }, async (t) => {
  const f = outputFixture(t)
  const output = join(f.actual, 'result.pdf')
  const layout = join(f.actual, 'layout.json')
  writeFileSync(layout, 'ORIGINAL TARGET')
  symlinkSync(layout, output)
  const result = await run([f.job, output, ...f.tools, '--layout', layout])
  assert.equal(result.code, 0, result.err)
  assert.equal(readFileSync(output).subarray(0, 5).toString(), '%PDF-')
  assert.equal(JSON.parse(readFileSync(layout, 'utf8')).pages.length, 1)
})

/** Case behavior is measured on the actual volume, so case-sensitive macOS and Windows directories remain valid. */
test('checks case-only output names using the destination filesystem without leaving probe files', { timeout: 120_000 }, async (t) => {
  const f = outputFixture(t)
  const probe = join(f.actual, 'volume-case-check')
  writeFileSync(probe, '')
  const ignoresCase = existsSync(join(f.actual, 'VOLUME-CASE-CHECK'))
  rmSync(probe)
  const output = join(f.actual, 'Case.pdf')
  const layout = join(f.alias, 'case.pdf')
  const result = await run([f.job, output, ...f.tools, '--layout', layout])
  if (ignoresCase) {
    assert.equal(result.code, 2, result.err)
    assert.equal(existsSync(output), false)
  } else {
    assert.equal(result.code, 0, result.err)
    assert.equal(readFileSync(output).subarray(0, 5).toString(), '%PDF-')
    assert.equal(JSON.parse(readFileSync(layout, 'utf8')).pages.length, 1)
  }
  assert.ok(readdirSync(f.actual).every((name) => !name.startsWith('.sheetfed-output-case-')))
})

/** Existing distinct directories prove separation without requiring writes to their common ancestor. */
test('allows case-distinct writable output directories under an unwritable shared parent', { timeout: 120_000 }, async (t) => {
  const f = outputFixture(t)
  const upper = join(f.folder, 'Reports')
  const lower = join(f.folder, 'reports')
  mkdirSync(upper)
  if (existsSync(lower)) return t.skip('This volume aliases case-only directory names.')
  mkdirSync(lower)
  chmodSync(f.folder, 0o555)
  try {
    const output = join(upper, 'result.pdf')
    const layout = join(lower, 'result.pdf')
    const result = await run([f.job, output, ...f.tools, '--layout', layout])
    assert.equal(result.code, 0, result.err)
    assert.equal(readFileSync(output).subarray(0, 5).toString(), '%PDF-')
    assert.equal(JSON.parse(readFileSync(layout, 'utf8')).pages.length, 1)
  } finally {
    chmodSync(f.folder, 0o755)
  }
})

/** Real subprocess output exercises runtime exit classification, diagnostic retention and temporary-file cleanup. */
test('a Java memory failure exits with code 1 and preserves its cause before a long stack trace', async () => {
  writeFileSync(path('memory.xml'), '<?xml version="1.0"?><article xmlns="http://docbook.org/ns/docbook" version="5.0"><title>T</title><para>Memory test.</para></article>')
  writeFileSync(path('memory-job.json'), JSON.stringify({ document: 'memory.xml', target: { type: 'pdf' } }))
  const diagnostic = 'java.lang.OutOfMemoryError: Java heap space\n' + Array.from({ length: 40 }, (_, index) => `  at frame${index}\n`).join('')
  writeFileSync(path('memory-jing.cjs'), `/** Emits a controlled JVM-like failure from a real validation subprocess. */\nprocess.stderr.write(${JSON.stringify(diagnostic)}); process.exitCode = 1\n`)
  writeFileSync(path('memory-tools.json'), JSON.stringify(configuredTools({
    javaInitialHeapMb: 0, javaMaxHeapMb: 0, jing: process.execPath, docbookRng: path('memory-jing.cjs')
  })))
  const result = await run([path('memory-job.json'), path('memory.pdf'), '--tools', path('memory-tools.json')])
  assert.equal(result.code, 1, result.err)
  assert.match(result.err, /ran out of memory/)
  assert.match(result.err, /java\.lang\.OutOfMemoryError: Java heap space/)
  assert.match(result.err, /frame39/)
  assert.doesNotMatch(result.err, /frame0\b/)
  assert.equal(existsSync(path('memory.pdf')), false)
  assert.deepEqual(readdirSync(temp).filter((name) => name.startsWith('sheetfed-docbook-')), [])
})

test('help and version go to standard output', async () => {
  const help = await run(['--help'])
  assert.deepEqual([help.code, help.err], [0, ''])
  assert.match(help.out.toString(), /Exit codes/)
  const version = (await run(['--version'])).out.toString()
  // Both installed executables and packaged modules show their built version, rather than the checkout's label.
  if (process.env.SHEETFED || process.env.SHEETFED_MODULE) assert.match(version, /^\S+\n$/)
  else assert.equal(version, 'development\n')
})

test('"-" writes only the PDF to standard output', async () => {
  const { code, out, err } = await run([job(), '-', '--browser', browser])
  assert.deepEqual([code, err, out.subarray(0, 5).toString()], [0, '', '%PDF-'])
  assert.match(out.subarray(-8).toString(), /%%EOF/)
})

test('loads ES module and CommonJS finishers, and their own dependencies', async () => {
  writeFileSync(path('suffix.mjs'), 'export const suffix = "%esm\\n"')
  writeFileSync(path('one.mjs'), `import { suffix } from './suffix.mjs'
    export default { name: 'one', run: (pdf) => Buffer.concat([pdf, Buffer.from(suffix)]) }`)
  writeFileSync(path('two.cjs'), `module.exports = { name: 'two', run: (pdf) => Buffer.concat([pdf, Buffer.from('%cjs\\n')]) }`)
  writeFileSync(path('empty.mjs'), 'export default {}')
  const args = [job(), path('finished.pdf'), '--browser', browser]
  const { code, err } = await run([...args, '--finish', path('one.mjs'), '--finish', path('two.cjs')])
  assert.equal(code, 0, err)
  assert.match(readFileSync(path('finished.pdf'), 'latin1'), /%esm\n%cjs\n$/)
  assert.equal((await run([...args, '--finish', path('empty.mjs')])).code, 2)
})

test('supplies files by name and adds policies to the environment policy', async () => {
  const shared = mkdtempSync(join(tmpdir(), 'sheetfed-cli-shared-'))
  try {
    writeFileSync(join(shared, 'a=b.css'), 'p::after { content: "SHARED" }')
    const args = [job({ styles: ['house.css'] }), '-', '--browser', browser]
    const file = `house.css=${join(shared, 'a=b.css')}`
    assert.equal((await run(args)).code, 1)
    assert.equal((await run([...args, '--file', file])).code, 0)
    assert.equal((await run([...args, '--file', 'house.css'])).code, 2)
    assert.equal((await run([...args, '--file', file, '--file', file])).code, 2)
    assert.equal((await run([...args, '--file', `../house.css=${shared}`])).code, 2)

    writeFileSync(path('allow.mjs'), 'export default () => {}')
    writeFileSync(path('refuse.cjs'), 'module.exports = () => { throw new Error("refused here") }')
    writeFileSync(path('notpolicy.mjs'), 'export default {}')
    const policy = (name) => ['--file', file, '--policy', path(name)]
    const refused = await run([...args, ...policy('refuse.cjs')])
    assert.deepEqual([refused.code, refused.err], [3, 'refused here\n'])
    assert.equal((await run([...args, ...policy('allow.mjs')])).code, 0)
    assert.equal((await run([...args, ...policy('allow.mjs')], { STRICT_MARKINGS: '1' })).code, 3)
    assert.equal((await run([...args, ...policy('notpolicy.mjs')])).code, 2)
  } finally {
    rmSync(shared, { recursive: true, force: true })
  }
})

test('restyles or replaces markings with a module', async () => {
  const marked = { markings: { classification: 'A' }, page: { margins: '20mm' } }
  const args = (name) => [job(marked), '-', '--browser', browser, '--markings', path(name)]
  writeFileSync(path('style.mjs'), 'export default { style: { color: "green", "font-size": "12pt" } }')
  writeFileSync(path('tall.mjs'), 'export default { style: { "font-size": "90pt" } }')
  writeFileSync(path('badstyle.mjs'), 'export default { maxLength: "long" }')
  writeFileSync(path('own.cjs'), `module.exports = () => ({ '': { 'top-left': { content: '"OWN"' } } })`)
  writeFileSync(path('none.cjs'), 'module.exports = () => null')
  assert.equal((await run(args('style.mjs'))).code, 0)
  assert.equal((await run(args('own.cjs'))).code, 0)
  const tall = await run(args('tall.mjs'))
  assert.equal(tall.code, 2)
  assert.match(tall.err, /@top-center does not fit in the page margin/)
  assert.equal((await run(args('badstyle.mjs'))).code, 2)
  assert.equal((await run(args('none.cjs'))).code, 2)
})

test('exits when a finisher is stuck or leaves something running', async () => {
  const args = (name, ...more) => [job(), '-', '--browser', browser, '--finish', path(name), ...more]
  writeFileSync(path('stuck.cjs'), 'module.exports = { name: "stuck", run: () => new Promise(() => setInterval(() => {}, 1000)) }')
  const start = Date.now()
  const stuck = await run(args('stuck.cjs', '--timeout', '3'))
  assert.deepEqual([stuck.code, stuck.err, stuck.out.length], [1, 'Publishing timed out after 3 seconds.\n', 0])
  assert.ok(Date.now() - start < 9000)

  // The whole PDF must still be written before the command exits.
  writeFileSync(path('open.cjs'), `module.exports = { name: 'open', run: (pdf) => { setInterval(() => {}, 1000); return Buffer.concat([pdf, Buffer.alloc(5e6, 32), Buffer.from('%END')]) } }`)
  const open = await run(args('open.cjs'))
  assert.equal(open.code, 0, open.err)
  assert.ok(open.out.length > 5e6)
  assert.equal(open.out.subarray(-4).toString(), '%END')
  for (const value of ['0', '-1', 'x', '90000']) assert.equal((await run([job(), '-', '--browser', browser, `--timeout=${value}`])).code, 2)
})

test('a failed save keeps the existing PDF', { skip: process.platform === 'win32' }, async () => {
  const output = path('keep.pdf')
  writeFileSync(output, 'ORIGINAL')
  // Grow the PDF in this process only, then exceed a file size limit that Chromium stays under.
  writeFileSync(path('grow.mjs'), `export default { name: 'grow', run: (pdf) => Buffer.concat([pdf, Buffer.alloc(200e6)]) }`)
  const quote = (value) => `'${value.replaceAll("'", "'\\''")}'`
  const line = [command, ...prefix, job(), output, '--browser', browser, '--finish', path('grow.mjs')].map(quote).join(' ')
  const child = spawn('bash', ['-c', `trap '' XFSZ; ulimit -f 100000; exec ${line}`], { env: { ...process.env, TMPDIR: temp } })
  let err = ''
  child.stderr.on('data', (data) => (err += data))
  const code = await new Promise((done) => child.on('close', done))
  assert.equal(code, 1, err)
  assert.match(err, /EFBIG/)
  assert.equal(readFileSync(output, 'utf8'), 'ORIGINAL')
  assert.deepEqual(readdirSync(root).filter((name) => name.endsWith('.partial')), [])
})

for (const [signal, expected] of [['SIGINT', 130], ['SIGTERM', 143]]) {
  test(`${signal} stops the job and removes the browser profile`, { skip: process.platform === 'win32' }, async () => {
    writeFileSync(path('hang.js'), 'window.publishReady = new Promise(() => {})')
    const output = path(`${signal}.pdf`)
    const { child, done } = start([job({ scripts: ['hang.js'] }), output, '--browser', browser])
    const profiles = () => readdirSync(temp).filter((name) => name.startsWith('sheetfed-'))
    while (!profiles().length && child.exitCode === null) await new Promise((next) => setTimeout(next, 20))
    await new Promise((next) => setTimeout(next, 1000))
    assert.equal(profiles().length, 1)
    child.kill(signal)
    const { code, err } = await done
    assert.deepEqual([code, err], [expected, `Stopped by ${signal}.\n`])
    assert.deepEqual(profiles(), [])
    assert.equal(existsSync(output), false)
  })
}
