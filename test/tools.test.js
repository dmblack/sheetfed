// Checks how the DocBook tools are read and run. No tools are needed: Node stands in for them.
import assert from 'node:assert/strict'
import childProcess from 'node:child_process'
import { EventEmitter } from 'node:events'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { PassThrough } from 'node:stream'
import { after, before, test } from 'node:test'
import { fop, readToolsFile } from '../src/fop.js'

let root
before(() => { root = mkdtempSync(join(tmpdir(), 'sheetfed-tools-test-')) })
after(() => root && rmSync(root, { recursive: true, force: true }))

const PATHS = { saxon: 'saxon.jar', jing: 'jing.jar', fop: 'fop.jar', docbookXsl: 'xsl', docbookRng: 'docbook.rng' }

/** Makes the independent PDF/A validator available only when its application jar is configured. */
test('veraPDF is an optional jar in the DocBook tools', () => {
  assert.equal(fop(PATHS).validatePdfA, undefined)
  assert.equal(typeof fop({ ...PATHS, veraPdf: 'validator.jar' }).validatePdfA, 'function')
  for (const veraPdf of ['', null, true, 'validator']) {
    assert.throws(() => fop({ ...PATHS, veraPdf }), /veraPdf must be/)
  }
})

/**
 * Captures the actual spawn arguments while controlling tool output without installing Java on the test host.
 * Tests run sequentially in this file; restoration also refreshes the adapter's named built-in import.
 * @param {import('node:test').TestContext} t Test context that owns the mock's lifetime.
 * @param {object} [result] Output and termination state of each controlled child.
 * @param {string} [result.stdout=''] Child standard output.
 * @param {string} [result.stderr=''] Child standard error.
 * @param {number|null} [result.code=0] Exit code, or null when a signal terminated the child.
 * @param {string|null} [result.signal=null] Termination signal, if any.
 * @returns {object[]} Recorded executable, argument list and spawn options for each invocation.
 */
function captureTools(t, { stdout = '', stderr = '', code = 0, signal = null } = {}) {
  const calls = []
  /** Models the child events consumed by the production adapter, including output before process closure. */
  const mocked = t.mock.method(childProcess, 'spawn', (command, args, options) => {
    calls.push({ command, args, options })
    const child = new EventEmitter()
    child.stdout = new PassThrough()
    child.stderr = new PassThrough()
    /** Defer output until the adapter has attached its listeners, as with a real subprocess. */
    queueMicrotask(() => {
      child.stdout.end(stdout)
      child.stderr.end(stderr)
      child.emit('close', code, signal)
    })
    return child
  })
  syncBuiltinESMExports()
  /** Restore both forms of the built-in export before the next test runs. */
  t.after(() => {
    mocked.mock.restore()
    syncBuiltinESMExports()
  })
  return calls
}

/** Every Java stage, including version probes, receives identical heap flags before its entry point. */
test('heap settings are passed directly to every Java invocation', async (t) => {
  const calls = captureTools(t, { stdout: 'Saxon-HE 9.9\nFOP Version 2.10\nopenjdk version "21.0.13.1"\n' })
  writeFileSync(join(root, 'VERSION.xsl'), '<fm:Version>1.79.2</fm:Version>')
  const tools = fop({ ...PATHS, docbookXsl: root, javaInitialHeapMb: 64, javaMaxHeapMb: 512 })
  await tools.versions()
  await tools.validate('document.xml')
  await tools.transform('style.xsl', 'document.xml', 'document.fo')
  await tools.layout('document.fo', 'config.xml', 'document.if')
  await tools.render('document.if', 'config.xml', 'document.pdf')
  assert.equal(calls.length, 7)
  /** Each call has one initial/max pair without introducing JVM environment variables. */
  for (const { command, args, options } of calls) {
    assert.equal(command, 'java')
    assert.deepEqual(args.filter((arg) => /^-Xm[sx]/.test(arg)), ['-Xms64m', '-Xmx512m'])
    const entry = args.findIndex((arg) => ['-jar', '-cp', '-version'].includes(arg))
    assert.ok(args.indexOf('-Xmx512m') < entry)
    assert.equal(options.env.JAVA_TOOL_OPTIONS, process.env.JAVA_TOOL_OPTIONS)
    assert.equal(options.env.JDK_JAVA_OPTIONS, process.env.JDK_JAVA_OPTIONS)
  }
})

/** Defaults and explicit zero values preserve the existing JVM behavior; either heap option also works alone. */
test('omitted or zero heap settings add no flags and each setting can be used alone', async (t) => {
  const calls = captureTools(t)
  /** Exercise the public constructor rather than duplicating the argument builder's implementation. */
  for (const settings of [{}, { javaInitialHeapMb: 0, javaMaxHeapMb: 0 }, { javaInitialHeapMb: 64 }, { javaMaxHeapMb: 256 }]) {
    await fop({ ...PATHS, ...settings }).layout('in.fo', 'config.xml', 'out.if')
  }
  assert.deepEqual(calls.map(({ args }) => args.filter((arg) => /^-Xm[sx]/.test(arg))), [[], [], ['-Xms64m'], ['-Xmx256m']])
})

/** Numeric validation prevents option injection, fractional units and contradictory explicit heap bounds. */
test('invalid heap settings are refused before starting a process', () => {
  /** Both fields accept only safe integer MiB values, with zero reserved for leaving an option unset. */
  for (const name of ['javaInitialHeapMb', 'javaMaxHeapMb']) {
    for (const value of [-1, 0.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1, '256', '256m -javaagent:other.jar', null, true]) {
      assert.throws(() => fop({ ...PATHS, [name]: value }), new RegExp(`${name} must be a non-negative safe integer`))
    }
  }
  assert.throws(() => fop({ ...PATHS, javaInitialHeapMb: 512, javaMaxHeapMb: 256 }), /javaInitialHeapMb must not exceed javaMaxHeapMb/)
})

/** Executable wrappers remain supported without flags and cannot silently ignore an explicit heap request. */
test('nonzero heap settings require Jing and FOP jars', () => {
  for (const name of ['jing', 'fop']) {
    assert.doesNotThrow(() => fop({ ...PATHS, [name]: name, javaInitialHeapMb: 0, javaMaxHeapMb: 0 }))
    assert.throws(() => fop({ ...PATHS, [name]: name, javaMaxHeapMb: 256 }), /heap settings require jar paths for jing and fop/)
  }
})

/** Tool-file settings use the same typed API, and caller overrides can replace or clear either file value. */
test('tools files accept heap settings and caller overrides', async (t) => {
  const calls = captureTools(t)
  const file = join(root, 'heap-tools.json')
  writeFileSync(file, JSON.stringify({ ...PATHS, javaInitialHeapMb: 64, javaMaxHeapMb: 512 }))
  await (await readToolsFile(file)).render('in.if', 'config.xml', 'out.pdf')
  await (await readToolsFile(file, { javaInitialHeapMb: 0, javaMaxHeapMb: 1024 })).render('in.if', 'config.xml', 'out.pdf')
  assert.deepEqual(calls.map(({ args }) => args.filter((arg) => /^-Xm[sx]/.test(arg))), [['-Xms64m', '-Xmx512m'], ['-Xmx1024m']])
})

/** Concurrent callers keep their own heap budgets without changing shared environment variables. */
test('concurrent adapters keep independent heap settings', async (t) => {
  const calls = captureTools(t)
  const environment = { JAVA_TOOL_OPTIONS: process.env.JAVA_TOOL_OPTIONS, JDK_JAVA_OPTIONS: process.env.JDK_JAVA_OPTIONS }
  const first = fop({ ...PATHS, javaMaxHeapMb: 256 })
  const second = fop({ ...PATHS, javaMaxHeapMb: 1024 })
  await Promise.all([first.layout('one.fo', 'config.xml', 'one.if'), second.layout('two.fo', 'config.xml', 'two.if')])
  assert.deepEqual(calls.map(({ args }) => args.filter((arg) => /^-Xm[sx]/.test(arg))), [['-Xmx256m'], ['-Xmx1024m']])
  assert.deepEqual({ JAVA_TOOL_OPTIONS: process.env.JAVA_TOOL_OPTIONS, JDK_JAVA_OPTIONS: process.env.JDK_JAVA_OPTIONS }, environment)
})

/** A root memory error stays visible when a stack trace extends beyond the normal twenty-line diagnostic tail. */
test('Java memory failures retain their cause and full output in every publishing stage', async (t) => {
  const cause = 'Exception in thread "main" java.lang.OutOfMemoryError: Java heap space'
  const stderr = `${cause}\n${Array.from({ length: 40 }, (_, index) => `  at frame${index}`).join('\n')}\n`
  captureTools(t, { stderr, code: 1 })
  const tools = fop(PATHS)
  /** Version and validation calls also reject memory failures despite allowing ordinary nonzero tool exits. */
  for (const [name, operation] of [
    ['saxon.jar', () => tools.versions()], ['jing.jar', () => tools.validate('document.xml')],
    ['saxon.jar', () => tools.transform('style.xsl', 'document.xml', 'out.fo')],
    ['fop.jar', () => tools.layout('in.fo', 'config.xml', 'out.if')], ['fop.jar', () => tools.render('in.if', 'config.xml', 'out.pdf')]
  ]) {
    await assert.rejects(operation(), (error) => {
      assert.equal(error.code, 'ERR_JAVA_OUT_OF_MEMORY')
      assert.equal(error.exitCode, 1)
      assert.equal(error.signal, null)
      assert.equal(error.output, stderr)
      assert.ok(error.message.startsWith(`${name} ran out of memory.`))
      assert.match(error.message, /ran out of memory/)
      assert.ok(error.message.includes(cause))
      assert.match(error.message, /frame39/)
      assert.doesNotMatch(error.message, /frame0\b/)
      return true
    })
  }
})

/** Native allocation exhaustion is distinguished from a document or stylesheet refusal. */
test('native JVM memory failures are reported clearly', async (t) => {
  const stderr = '# There is insufficient memory for the Java Runtime Environment to continue.\n# Native memory allocation (mmap) failed to map 1048576 bytes.\n'
  captureTools(t, { stderr, code: 1 })
  await assert.rejects(fop(PATHS).layout('in.fo', 'config.xml', 'out.if'), (error) =>
    error.code === 'ERR_JAVA_OUT_OF_MEMORY' && error.output === stderr && /Native memory allocation/.test(error.message))
})

/** Configuration options and document text can name memory conditions without an actual JVM failure. */
test('OOM-related JVM options and document diagnostics do not misclassify an ordinary failure', async (t) => {
  const stderr = 'NOTE: Picked up JDK_JAVA_OPTIONS: -XX:+HeapDumpOnOutOfMemoryError\nInvalid document value: Java heap space; GC overhead limit exceeded.\nInvalid exception name: "java.lang.OutOfMemoryError".\n'
  captureTools(t, { stderr, code: 1 })
  await assert.rejects(fop(PATHS).layout('in.fo', 'config.xml', 'out.if'), (error) =>
    error.code === undefined && error.exitCode === 1 && error.message.startsWith('fop.jar failed:'))
})

/** A signal without a Java allocation diagnostic is preserved without guessing why the process was killed. */
test('a signalled child is not automatically classified as a Java memory failure', async (t) => {
  captureTools(t, { code: null, signal: 'SIGKILL', stderr: 'Unfinished tool diagnostic.\n' })
  const tools = fop(PATHS)
  /** Validation and version probes must reject process termination even when ordinary exit codes are inspected later. */
  for (const operation of [() => tools.validate('document.xml'), () => tools.versions(), () => tools.layout('in.fo', 'config.xml', 'out.if')]) {
    await assert.rejects(operation(), (error) => error.code === undefined && error.exitCode === null
      && error.signal === 'SIGKILL' && /terminated by SIGKILL/.test(error.message))
  }
})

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
