// Run with: BROWSER=/usr/bin/chromium npm test   (also needs pdftotext and pdftoppm from Poppler)
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { createSocket } from 'node:dgram'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { chromium } from '../src/chromium.js'
import { environmentPolicy, JobError, PolicyError, publish } from '../src/publish.js'

const browser = chromium(process.env.BROWSER)
let root
before(() => {
  assert.ok(process.env.BROWSER, 'Set BROWSER to a Chromium executable.')
  root = mkdtempSync(join(tmpdir(), 'sheetfed-test-'))
})
after(() => root && rmSync(root, { recursive: true, force: true }))

const html = (body, head = '') => `<!doctype html><meta charset="utf-8"><title>T</title>${head}${body}`
const job = (body, extra = {}, head) => {
  writeFileSync(join(root, 'document.html'), html(body, head))
  return { document: 'document.html', target: { type: 'pdf' }, ...extra }
}
const run = (input, options = {}) => publish(input, { browser, root, policies: [], ...options })
const pages = (pdf) => execFileSync('pdftotext', ['-eol', 'unix', '-layout', '-', '-'], { input: pdf }).toString().split('\f').slice(0, -1)

/**
 * Supplies a fast CDP connection backed by an already checked PDF, without process startup or shutdown delays.
 * @param {Buffer} pdf Valid bytes prepared outside any measured timeout region.
 * @param {object} [options] Controlled connection behavior for the test.
 * @param {string} [options.stuck] CDP method whose response never settles.
 * @param {function(): void} [options.onClose] Records that the publisher closed its supplied connection.
 * @returns {function(): Promise<object>} Caller-supplied browser factory with immediate cleanup.
 */
function fakeBrowser(pdf, { stuck, onClose } = {}) {
  /** Each publishing attempt owns its listeners and connection state, as a real browser connection does. */
  return async () => {
    const events = new Map()
    const evaluated = { pages: [], problems: [], links: [], notes: 0, length: 0 }
    return {
      /** Registers the page events used by the normal publishing path. */
      on(name, listener) { events.set(name, listener) },
      /** Records cleanup without imposing an external process's shutdown time on the test. */
      async close() { onClose?.() },
      /** Resolves the tested CDP responses, or deliberately leaves the selected method pending. */
      async send(method) {
        if (method === stuck) return new Promise(() => {})
        if (method === 'Page.navigate') setImmediate(() => events.get('Page.loadEventFired')())
        if (method === 'Runtime.evaluate') return { result: { value: evaluated } }
        if (method === 'Page.printToPDF') return { data: pdf.toString('base64') }
        return {}
      }
    }
  }
}

test('the environment policy only limits markings when it is on', () => {
  const check = (markings, env, strict) => environmentPolicy({ env, strict })({ markings })
  const env = { STRICT_MARKINGS: '1', CLASSIFICATION: 'OFFICIAL | SECRET', DLM: 'Legal' }
  check({ classification: 'SECRET', handling: 'Legal' }, env)
  check({ classification: 'OFFICIAL' }, env)
  assert.throws(() => check({ classification: 'TOP SECRET' }, env), /not allowed by CLASSIFICATION/)
  assert.throws(() => check({ classification: 'secret' }, env), /not allowed/)
  assert.throws(() => check({ classification: 'SECRET', handling: 'Other' }, env), /not allowed by DLM/)
  assert.throws(() => check(undefined, env), /classification is required/)
  const pages = (annex) => ({ classification: 'OFFICIAL', pages: { annex } })
  check(pages({ classification: 'SECRET', handling: 'Legal' }), env)
  assert.throws(() => check(pages({ classification: 'TOP SECRET' }), env), /"TOP SECRET" is not allowed/)
  assert.throws(() => check(pages({ classification: 'SECRET', handling: 'Other' }), env), /"Other" is not allowed/)
  assert.throws(() => check(pages({ handling: 'Legal' }), env), /classification is required/)
  assert.throws(() => check({ classification: 'SECRET' }, {}, true), /not allowed/)
  for (const on of ['true', 'yes', 'on']) assert.throws(() => check({}, { STRICT_MARKINGS: on }, false))
  for (const off of [undefined, '', '0', 'false']) check({ classification: 'ANY' }, { STRICT_MARKINGS: off })
})

test('any policy can refuse a job before the browser starts, but not change it', async () => {
  const input = job('<p>x', { page: { margins: '20mm' }, markings: { classification: 'A' } })
  const refuse = (policy, pattern) => assert.rejects(
    run(input, { policies: [policy], browser: () => assert.fail('browser started') }),
    (error) => error instanceof PolicyError && pattern.test(error.message))
  await refuse(() => { throw new Error('no thanks') }, /no thanks/)
  await refuse(async () => false, /refused/)
  await refuse('not a function', /not a function/)
  const [page] = pages(await run(input, { policies: [(copy) => { copy.markings.classification = 'CHANGED' }] }))
  assert.match(page, /A/)
  assert.doesNotMatch(page, /CHANGED/)
})

test('the environment policy is used by default', async () => {
  const { STRICT_MARKINGS } = process.env
  process.env.STRICT_MARKINGS = '1'
  try {
    await assert.rejects(publish(job('<p>'), { browser, root }), PolicyError)
  } finally {
    if (STRICT_MARKINGS === undefined) delete process.env.STRICT_MARKINGS
    else process.env.STRICT_MARKINGS = STRICT_MARKINGS
  }
})

test('files outside the job folder can only be supplied by name', async () => {
  const outside = mkdtempSync(join(tmpdir(), 'sheetfed-shared-'))
  try {
    writeFileSync(join(outside, 'house.css'), '@import "more.css"; p::after { content: "FROM-PATH" }')
    writeFileSync(join(root, 'local.css'), 'h1::after { content: "LOCAL" }')
    const input = job('<h1></h1><p></p><div></div>', { styles: ['./shared/house.css', 'local.css'] })
    await assert.rejects(run(input), /house\.css/)
    const files = {
      'shared/house.css': join(outside, 'house.css'),
      'shared/more.css': Buffer.from('div::after { content: "FROM-BYTES" }'),
      'local.css': Buffer.from('h1::after { content: "SUPPLIED" }')
    }
    const [page] = pages(await run(input, { files }))
    for (const text of ['FROM-PATH', 'FROM-BYTES', 'SUPPLIED']) assert.match(page, new RegExp(text))
    assert.doesNotMatch(page, /LOCAL/)
    for (const name of ['/a', '../a', 'a/../b', './a', 'a\\b', '']) {
      await assert.rejects(run(input, { files: { [name]: 'x' } }), /Invalid name/)
    }
    await assert.rejects(run(input, { files: { a: 1 } }), /must be a path or a Uint8Array/)
  } finally {
    rmSync(outside, { recursive: true, force: true })
  }
})

test('a refused marking never starts the browser', async () => {
  const input = job('<p>x', { markings: { classification: 'SECRET' }, page: { margins: '20mm' } })
  await assert.rejects(run(input, {
    policies: [environmentPolicy({ env: {}, strict: true })], browser: () => assert.fail('browser started')
  }), /not allowed by CLASSIFICATION/)
})

test('prints markings, page numbers, page size and style values', async () => {
  const input = job('<h1>One</h1><h1 style="break-before:page">Two</h1>', {
    style: { headingColor: '#123456' },
    page: { size: 'A4', orientation: 'landscape', margins: '20mm', border: '1pt solid #000000', numbers: true },
    markings: { classification: 'SECRET', handling: 'Legal' }
  })
  const pdf = await run(input, {
    policies: [environmentPolicy({ strict: true, env: { CLASSIFICATION: 'SECRET', DLM: 'Legal' } })]
  })
  const result = pages(pdf)
  assert.equal(result.length, 2)
  result.forEach((page, index) => {
    assert.equal(page.match(/SECRET/g).length, 2)
    assert.equal(page.match(/Legal/g).length, 2)
    assert.match(page, new RegExp(`${index + 1} ?/ ?2`))
  })
  assert.match(execFileSync('pdfinfo', ['-'], { input: pdf }).toString(), /Page size:\s+84\d(\.\d+)? x 59\d/)
})

test('the same job with a date gives identical bytes', async () => {
  const input = job('<h1>Same</h1>', { target: { type: 'pdf', date: '2020-01-02T03:04:05Z' } })
  const first = await run(input)
  await new Promise((resolve) => setTimeout(resolve, 1100))
  assert.ok(first.equals(await run(input)))
  assert.match(first.toString('latin1'), /\/CreationDate \(D:20200102030405\+00'00'\)/)
})

test('applies supplied stylesheets and waits for scripts', async () => {
  writeFileSync(join(root, 'a b.css'), 'p::after { content: var(--my-label) }')
  writeFileSync(join(root, 'layout.js'), `window.publishReady = new Promise((done) => setTimeout(() => {
    document.body.append('LAID OUT'); done() }, 300))`)
  const [page] = pages(await run(job('<p>', { styles: ['a b.css'], scripts: ['layout.js'], style: { myLabel: '"STYLED"' } })))
  assert.match(page, /STYLED/)
  assert.match(page, /LAID OUT/)
  writeFileSync(join(root, 'bad.js'), 'window.publishReady = Promise.reject(new Error("layout broke"))')
  await assert.rejects(run(job('<p>', { scripts: ['bad.js'] })), /layout broke/)
})

const write = (name, text, encoding = 'utf8') => writeFileSync(join(root, name), Buffer.from(text, encoding))
const publishText = async (head) => {
  write('encoded.html', `${head}<title>T</title><p>Caf\u00e9 r\u00e9sum\u00e9</p>`, 'latin1')
  return pages(await run({ document: 'encoded.html', target: { type: 'pdf' } }))[0]
}
const refuse = (head, reason) => assert.rejects(publishText(head), reason)

test('reads the encoding an HTML file declares', async () => {
  assert.match(await publishText('<!doctype html><meta charset="iso-8859-1">'), /Café résumé/)
  assert.match(await publishText('<!doctype html><meta http-equiv="Content-Type" content="text/html; charset=windows-1252">'), /Café résumé/)
  assert.match(await publishText('<?xml version="1.0" encoding="ISO-8859-1"?><!doctype html>'), /Café résumé/)
})

test('refuses HTML it cannot decode', async () => {
  await refuse('<!doctype html>', /encoded\.html \(is not valid UTF-8 and does not declare another encoding/)
  await refuse('<!doctype html><!-- <meta charset="latin1"> -->', /is not valid UTF-8/)
  await refuse('<!doctype html><meta charset="utf-8">', /is not valid utf-8, the encoding it declares/)
  await refuse('<!doctype html><meta charset="iso-2022-kr">', /declares the encoding "iso-2022-kr", which is not supported/)
  await refuse('<?xml version="1.0" encoding="UTF-8"?><meta charset="latin1">', /declares two encodings/)
})

test('reads UTF-16 with a byte order mark, and refuses stylesheets and scripts that are not UTF-8', async () => {
  write('utf16.html', '\ufeff<!doctype html><title>T</title><p>Caf\u00e9 \u2713</p>', 'utf16le')
  assert.match(pages(await run({ document: 'utf16.html', target: { type: 'pdf' } }))[0], /Café ✓/)
  write('latin1.css', 'p::after { content: "caf\u00e9" }', 'latin1')
  await assert.rejects(run(job('<p>', { styles: ['latin1.css'] })), /latin1\.css \(is not valid UTF-8\. Save it as UTF-8/)
  write('latin1.js', 'document.title = "caf\u00e9"', 'latin1')
  await assert.rejects(run(job('<p>', { scripts: ['latin1.js'] })), /latin1\.js \(is not valid UTF-8\. Save it as UTF-8/)
})

/**
 * Encodes a job script with a BOM and an explicit byte order, without relying on platform encodings.
 * @param {string} text Script source, including any non-ASCII characters under test.
 * @param {string} encoding UTF-8, UTF-16 little endian, or UTF-16 big endian.
 * @returns {Buffer} Original bytes used by the publisher and its metadata hashes.
 */
function encodedScript(text, encoding) {
  const bytes = Buffer.from(`\ufeff${text}`, encoding === 'utf-8' ? 'utf8' : 'utf16le')
  return encoding === 'utf-16be' ? bytes.swap16() : bytes
}

/** Each supported BOM must preserve Unicode and the job's asynchronous ready promise in the finished PDF. */
for (const encoding of ['utf-8', 'utf-16le', 'utf-16be']) {
  test(`executes ${encoding} job scripts with a BOM and waits for their ready promise`, async () => {
    const name = `script-${encoding}.js`
    const source = `/** Completes the disposable layout asynchronously with non-ASCII text. */
      window.publishReady = new Promise((done) => setTimeout(() => {
        document.querySelector('p').textContent = 'Café résumé ✓'; done()
      }, 30))`
    writeFileSync(join(root, name), encodedScript(source, encoding))
    const [page] = pages(await run(job('<p>Before the script.</p>', { scripts: [name] })))
    assert.match(page, /Café résumé ✓/)
    assert.doesNotMatch(page, /Before the script/)
  })
}

/** Script decoding follows content and BOMs even when the filename has no JavaScript extension. */
test('decodes a BOM-encoded job script without a recognized filename extension', async () => {
  writeFileSync(join(root, 'layout.payload'), encodedScript('document.querySelector("p").textContent = "Résumé ✓"', 'utf-16be'))
  const [page] = pages(await run(job('<p>Before.</p>', { scripts: ['layout.payload'] })))
  assert.match(page, /Résumé ✓/)
  writeFileSync(join(root, 'empty-script'), Buffer.alloc(0))
  assert.match(pages(await run(job('<p>An empty script leaves this text.</p>', { scripts: ['empty-script'] })))[0], /An empty script leaves this text/)
})

/** Malformed byte sequences must fail decoding, including filenames which bypass network media-type detection. */
test('refuses malformed UTF-8 and UTF-16 job scripts before evaluating them', async () => {
  const malformed = [
    ['truncated.payload', Buffer.from([0xe2, 0x82]), 'UTF-8'],
    ['odd-le.js', Buffer.from([0xff, 0xfe, 0x61]), 'utf-16le'],
    ['odd-be.js', Buffer.from([0xfe, 0xff, 0x61]), 'utf-16be'],
    ['surrogate-le.js', Buffer.from([0xff, 0xfe, 0x00, 0xd8]), 'utf-16le'],
    ['surrogate-be.js', Buffer.from([0xfe, 0xff, 0xd8, 0x00]), 'utf-16be']
  ]
  for (const [name, bytes, encoding] of malformed) {
    writeFileSync(join(root, name), bytes)
    await assert.rejects(run(job('<p>Unchanged.</p>', { scripts: [name] })),
      (error) => error.message.startsWith(`Could not load ${name} (is not valid ${encoding}`))
  }
})

const readInfo = (pdf) => Object.fromEntries(execFileSync('pdfinfo', ['-custom', '-'], { input: pdf }).toString().replace(/\r\n/g, '\n') // Windows ends lines with CR LF.
  .split('\n').map((line) => /^(\w+):\s+(.*)$/.exec(line)?.slice(1)).filter(Boolean))
const sha256 = (text) => createHash('sha256').update(text).digest('hex')

test('records the versions, settings and file hashes in the PDF metadata', async () => {
  const outside = mkdtempSync(join(tmpdir(), 'sheetfed-outside-'))
  try {
    writeFileSync(join(outside, 'house.css'), 'p { color: navy }')
    const input = job('<p>text</p>', {
      styles: ['house.css'], page: { size: 'A5', margins: '15mm' }, markings: { classification: 'OFFICI\u00c9 \u2713' }
    })
    const options = { files: { 'house.css': join(outside, 'house.css') } }
    const pdf = await run(input, options)
    const info = readInfo(pdf)
    const details = JSON.parse(info.Sheetfed)
    assert.equal(info.Title, 'T')
    assert.match(info.Producer, /^Sheetfed development; (Headless)?Chrome\/\d+\.\d+\.\d+\.\d+$/)
    assert.match(details.browser, /^(Headless)?Chrome\/[\d.]+ @[0-9a-f]{40}$/)
    assert.deepEqual(details, {
      sheetfed: 'development',
      browser: details.browser,
      document: `document.html sha256:${sha256(html('<p>text</p>'))}`,
      styles: [`house.css sha256:${sha256('p { color: navy }')}`],
      page: { size: 'A5', margins: '15mm' },
      markings: { classification: 'OFFICI\u00c9 \u2713' }
    })
    assert.ok(!info.Sheetfed.includes(outside), 'paths on this machine are never recorded')
    assert.match(pages(pdf)[0], /text/)

    const minimal = JSON.parse(readInfo(await run({ ...input, metadata: 'minimal', allowQuirksMode: true }, options)).Sheetfed)
    assert.deepEqual(minimal, {
      sheetfed: 'development', browser: details.browser, document: details.document.replace('document.html ', ''),
      styles: [details.styles[0].replace('house.css ', '')]
    })
    await assert.rejects(run({ ...input, metadata: 'none' }, options), /metadata must be "full" or "minimal"/)
  } finally {
    rmSync(outside, { recursive: true, force: true })
  }
})

test('refuses quirks mode unless the job allows it', async () => {
  const publishWith = (start, extra) => {
    writeFileSync(join(root, 'mode.html'), `${start}<meta charset="utf-8"><title>T</title><p id="mode"></p>
      <script>document.getElementById('mode').textContent = document.compatMode</script>`)
    return run({ document: 'mode.html', target: { type: 'pdf' }, ...extra })
  }
  const quirks = /mode\.html would be laid out in quirks mode \((.+)\)[^]*Start it with <!DOCTYPE html>, or set "allowQuirksMode": true/
  await assert.rejects(publishWith(''), (error) => error instanceof JobError && quirks.exec(error.message)[1] === 'no doctype')
  await assert.rejects(publishWith('<!DOCTYPE HTML PUBLIC "-//W3C//DTD HTML 3.2 Final//EN">'), /quirks mode \(<!DOCTYPE html PUBLIC "-\/\/W3C\/\/DTD HTML 3\.2 Final\/\/EN">\)/)
  assert.match(pages(await publishWith('', { allowQuirksMode: true }))[0], /BackCompat/)
  // Limited quirks mode only changes line heights around images in table cells.
  const transitional = '<!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.0 Transitional//EN" "http://www.w3.org/TR/xhtml1/DTD/xhtml1-transitional.dtd">'
  assert.match(pages(await publishWith(transitional))[0], /CSS1Compat/)
  await assert.rejects(publishWith('<!doctype html>', { allowQuirksMode: 'yes' }), /Invalid allowQuirksMode/)
})

test('missing, outside, remote and broken files stop publishing', async () => {
  // A link to a file outside the job folder. Windows lets only some users make links.
  const outside = mkdtempSync(join(tmpdir(), 'sheetfed-link-'))
  writeFileSync(join(outside, 'secret.txt'), 'secret')
  let linked = true
  try { symlinkSync(join(outside, 'secret.txt'), join(root, 'link.txt')) } catch (error) { if (error.code !== 'EPERM') throw error; linked = false }
  writeFileSync(join(root, 'bad.woff2'), 'not a font')
  await assert.rejects(run(job('<img src="missing.png">')), /missing\.png/)
  if (linked) await assert.rejects(run(job('<img src="link.txt">')), /Outside the job folder/)
  rmSync(outside, { recursive: true, force: true })
  await assert.rejects(run(job('<img src="..%2f..%2fetc%2fhostname">')), /Outside the job folder|ENOENT/)
  await assert.rejects(run(job('<img src="https://example.com/x.png">')), /not a supplied file/)
  await assert.rejects(run(job('<p>', { styles: ['missing.css'] })), /missing\.css/)
  await assert.rejects(run(job('<p>', { fonts: [{ family: 'Bad', source: 'bad.woff2' }] })), /Error in page/)
  await assert.rejects(run({ ...job('<p>'), document: 'missing.html' }), /missing\.html/)
  await run(job('<img src="data:image/gif;base64,R0lGODlhAQABAAAAACwAAAAAAQABAAA=">'))
})

test('scripts, frames, workers and sockets cannot reach a local server', async () => {
  const hits = []
  const server = createServer((request, response) => { hits.push(request.url); response.end('x') })
  server.on('upgrade', (request, socket) => { hits.push(request.url); socket.destroy() })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const host = `127.0.0.1:${server.address().port}`
  // Each attempt must finish, so this cannot pass if the browser or script never runs.
  writeFileSync(join(root, 'net.js'), `
    const attempt = (start) => new Promise(start)
    window.publishReady = Promise.all([
      attempt((done) => fetch('http://${host}/fetch').then(() => done('reached'), () => done('blocked'))),
      attempt((done) => {
        const code = 'fetch("http://${host}/worker").then(() => postMessage("reached"), () => postMessage("blocked"))'
        new Worker(URL.createObjectURL(new Blob([code]))).onmessage = ({ data }) => done(data)
      }),
      attempt((done) => {
        const socket = new WebSocket('ws://${host}/socket')
        socket.onopen = () => done('reached')
        socket.onerror = () => done('blocked')
      }),
      attempt((done) => {
        const frame = Object.assign(document.createElement('iframe'), { src: 'http://${host}/frame' })
        frame.onload = () => done('finished')
        document.body.append(frame)
      })
    ]).then((results) => { throw new Error('ATTEMPTS ' + results.join()) })`)
  try {
    assert.equal(await (await fetch(`http://${host}/control`)).text(), 'x')
    /**
     * Use the normal publishing budget for real browser startup and all four completed attempts.
     * The exact completion results and server hits establish this boundary; deadline behavior has its own tests.
     */
    await assert.rejects(run(job('<p>', { scripts: ['net.js'] })), /ATTEMPTS blocked,blocked,blocked,finished/)
    assert.deepEqual(hits, ['/control'])
  } finally {
    server.closeAllConnections()
    server.close()
  }
})

test('finishers run in order and requested attachments are never skipped', async () => {
  await assert.rejects(
    run(job('<p>', { target: { type: 'pdf', attachments: [{ name: 'a', source: 'a' }] } })), /handles "attachments"/)
  const add = (name) => ({ name, run: (pdf) => Buffer.concat([pdf, Buffer.from(`%${name}\n`)]) })
  const pdf = await run(job('<p>'), { finishers: [add('first'), add('second')] })
  assert.ok(pdf.toString('latin1').endsWith('%first\n%second\n'))
  await assert.rejects(run(job('<p>'), { finishers: [{ name: 'broken', run: () => 'nope' }] }), /"broken" did not return a PDF/)
})

test('rejects invalid jobs', async () => {
  const bad = (extra, pattern) => assert.rejects(run(job('<p>', extra)), pattern)
  await bad({ marking: {} }, /Unknown field: job\.marking/)
  await bad({ markings: { clasification: 'SECRET' } }, /Unknown field/)
  await bad({ markings: 'SECRET' }, /must be an object/)
  await bad({ page: { margins: '1mm } body { color: red' } }, /Invalid page\.margins/)
  await bad({ target: { type: 'pdf', date: '2026-02-30T00:00:00Z' } }, /target\.date/)
  // A PDF date has whole seconds.
  await bad({ target: { type: 'pdf', date: '2026-12-01T00:00:00.123Z' } }, /target\.date must look like/)
  await bad({ target: { type: 'docx' } }, /target\.type/)
  await bad({ target: { type: 'pdf', conformance: 'PDF/A-2b' } }, /target.conformance can only be used with a DocBook document/)
})

test('any connection can be supplied, and it is always closed', async () => {
  const real = await run(job('<p>'))
  let closed = 0
  /** Counts closure independently for each connection, including the one deliberately stuck while printing. */
  const fake = (stuck) => fakeBrowser(real, { stuck, onClose: () => { closed += 1 } })
  // Sheetfed adds its metadata to the end of whatever the connection printed.
  const fromFake = await run(job('<p>'), { browser: fake() })
  assert.ok(fromFake.subarray(0, real.length).equals(real))
  assert.match(readInfo(fromFake).Producer, /^Sheetfed development; unknown browser$/)
  await assert.rejects(run(job('<p>'), { browser: fake('Page.printToPDF'), timeout: 200 }), /timed out/)
  assert.equal(closed, 2)
  await assert.rejects(run(job('<p>'), { browser: 'chromium' }), /browser function/)
})

test('nothing in the document can change between the check and printing', async () => {
  writeFileSync(join(root, 'late.js'), `
    const add = (name) => document.body.append(' ' + name + 'x'.repeat(300))
    addEventListener('beforeprint', () => add('BEFOREPRINT'))
    matchMedia('print').addEventListener('change', () => add('MEDIA'))
    new ResizeObserver(() => document.readyState === 'complete' && innerWidth < 700 && add('RESIZE')).observe(document.documentElement)
    window.publishReady = new Promise((done) => setTimeout(() => { setInterval(() => innerWidth < 700 && add('TIMER'), 1); done() }, 100))`)
  const [page] = pages(await run(job('<p>ORIGINAL</p>', { scripts: ['late.js'], page: { size: 'A4', margins: '20mm' } })))
  assert.match(page, /ORIGINAL/)
  assert.doesNotMatch(page, /BEFOREPRINT|MEDIA|RESIZE|TIMER|xxx/)
})

test('turning scripts off does not change how the document looks', async () => {
  const rule = (media, name) => `@media ${media} { p.${name}::after { content: "WRONG-${name}" } }`
  const css = `${rule('(scripting: none)', 'a')} ${rule('not (scripting: enabled)', 'b')} ${rule('( scripting : initial-only )', 'c')}
    @supports (color: red) { ${rule('tty, (scripting:none) and (min-width: 1px)', 'd')} }
    @media print and (scripting) { p.e::after { content: "RIGHT-e" } } @media (scripting: enabled) { p.f::after { content: "RIGHT-f" } }`
  writeFileSync(join(root, 'inner.css'), rule('(scripting: none)', 'g'))
  writeFileSync(join(root, 'outer.css'), '@import "inner.css"; @import "late.css" (scripting: none);')
  writeFileSync(join(root, 'late.css'), 'p.h::after { content: "WRONG-h" }')
  const body = `<style>${css}</style><style media="(scripting: none)">p.i::after { content: "WRONG-i" }</style>
    ${[...'abcdefghi'].map((name) => `<p class="${name}">${name}</p>`).join('')}
    <noscript><p>WRONG-noscript</p></noscript><style>noscript { display: block !important }</style>
    <div><template shadowrootmode="open"><style>${rule('(scripting: none)', 's')}</style><p class="s">s</p><noscript>WRONG-shadow</noscript></template></div>`
  const [page] = pages(await run(job(body, { styles: ['outer.css'] })))
  assert.doesNotMatch(page, /WRONG|<p>/)
  assert.match(page, /RIGHT-e/)
  assert.match(page, /RIGHT-f/)
  // The original CSS is still checked for features that Chromium does not support.
  await assert.rejects(run(job('<style>@media (scripting: none) { p { float: footnote } }</style><p>x</p>')), /float: footnote/)
})

test('the time limit covers policies, connecting and finishers', async () => {
  /** Prepare valid output before measuring deadlines; the connection itself has immediate cleanup. */
  const real = await run(job('<p>'))
  const supplied = fakeBrowser(real)
  const never = () => new Promise(() => {})
  /** Checks the existing wall-clock bound, including the documented short grace for uncooperative work. */
  const timesOut = async (options, limit = 300) => {
    const start = Date.now()
    let timeoutError
    await assert.rejects(run(job('<p>'), { browser: supplied, timeout: limit, ...options }), (error) => {
      assert.match(error.message, /timed out after/)
      timeoutError = error
      return true
    })
    assert.ok(Date.now() - start < limit + 4000)
    return timeoutError
  }
  await timesOut({ policies: [never] })
  await timesOut({ browser: never })
  let entered = false
  let stopped
  const finisher = {
    name: 'stuck',
    /** Records entry and the publisher's abort reason while deliberately refusing to settle. */
    run(pdf, copy, read, signal) {
      entered = true
      signal.addEventListener('abort', () => { stopped = signal.reason }, { once: true })
      return never()
    }
  }
  const refusal = await timesOut({ finishers: [finisher] }, 3000)
  assert.ok(entered, 'The deadline test must reach the stuck finisher.')
  assert.equal(stopped, refusal, 'The finisher must receive the same timeout reason as the caller.')

  // A browser that connects too late must still be closed.
  let closed = false
  const late = async () => {
    await new Promise((resolve) => setTimeout(resolve, 600))
    return { send: never, on() {}, close: async () => { closed = true } }
  }
  await timesOut({ browser: late })
  await new Promise((resolve) => setTimeout(resolve, 700))
  assert.ok(closed)

  // Work that can be stopped is told why, and gets time to clean up.
  let politeEntered = false
  let politeReason
  let cleaned = false
  const polite = {
    name: 'polite',
    /** Settles only after cancellation and a short cleanup, preserving the original timeout diagnosis. */
    run(pdf, copy, read, signal) {
      politeEntered = true
      return new Promise((_, reject) => signal.addEventListener('abort', () => {
        politeReason = signal.reason
        setTimeout(() => { cleaned = /timed out/.test(signal.reason.message); reject(new Error('stopped')) }, 200)
      }, { once: true }))
    }
  }
  const politeRefusal = await timesOut({ finishers: [polite] }, 1000)
  assert.ok(politeEntered, 'The deadline test must reach the cooperative finisher.')
  assert.equal(politeReason, politeRefusal)
  assert.ok(cleaned)
  for (const timeout of [0, -1, NaN, '5']) await assert.rejects(run(job('<p>'), { timeout }), /timeout must be/)
})

test('WebRTC cannot send anything, with or without the launcher settings', async () => {
  const received = []
  const server = createSocket('udp4')
  server.on('message', (data) => received.push(data.length))
  await new Promise((resolve) => server.bind(0, '127.0.0.1', resolve))
  const { port } = server.address()
  const attempt = `(async (Connection) => {
    if (!Connection) return 'removed'
    const peer = new Connection({ iceServers: [{ urls: 'stun:127.0.0.1:${port}' }] })
    peer.createDataChannel('x')
    await peer.setLocalDescription(await peer.createOffer())
    await new Promise((done) => setTimeout(done, 2000))
    return 'tried'
  })`
  try {
    // Prove that the server works, so that nothing received means nothing sent.
    const control = createSocket('udp4')
    await new Promise((resolve) => control.send('control', port, '127.0.0.1', resolve))
    control.close()
    while (!received.length) await new Promise((resolve) => setTimeout(resolve, 10))
    received.length = 0

    // The launcher's settings, without the rest of Sheetfed.
    const { send, close } = await browser()
    try {
      const { targetId } = await send('Target.createTarget', { url: 'about:blank' })
      const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true })
      const { result } = await send('Runtime.evaluate', {
        expression: `${attempt}(RTCPeerConnection)`, awaitPromise: true, returnByValue: true
      }, sessionId)
      assert.equal(result.value, 'tried')
    } finally {
      await close()
    }
    assert.deepEqual(received, [])

    // The core removes WebRTC from the page and its frames.
    writeFileSync(join(root, 'rtc.js'), `window.publishReady = (async () => {
      const frame = document.body.appendChild(document.createElement('iframe'))
      const results = [${attempt}(window.RTCPeerConnection), ${attempt}(window.webkitRTCPeerConnection), ${attempt}(frame.contentWindow.RTCPeerConnection)]
      throw new Error('WEBRTC ' + (await Promise.all(results)).join())
    })()`)
    await assert.rejects(run(job('<p>', { scripts: ['rtc.js'] })), /WEBRTC removed,removed,removed/)
    assert.deepEqual(received, [])
  } finally {
    server.close()
  }
})

test('times out, reports a bad browser and cleans up', async () => {
  // A private temporary folder keeps profiles from other tests out of the count.
  const temp = mkdtempSync(join(root, 'tmp-'))
  // Node's temporary folder is TMPDIR, or TMP and TEMP on Windows.
  const saved = { TMPDIR: process.env.TMPDIR, TMP: process.env.TMP, TEMP: process.env.TEMP }
  Object.assign(process.env, { TMPDIR: temp, TMP: temp, TEMP: temp })
  after(() => { for (const [key, value] of Object.entries(saved)) if (value === undefined) delete process.env[key]; else process.env[key] = value })
  const profiles = () => readdirSync(temp).filter((name) => name.startsWith('sheetfed-')).length
  writeFileSync(join(root, 'hang.js'), 'window.publishReady = new Promise(() => {})')
  const hanging = assert.rejects(run(job('<p>', { scripts: ['hang.js'] }), { timeout: 4000 }), /timed out/)
  await new Promise((resolve) => setTimeout(resolve, 2000))
  assert.equal(profiles(), 1) // Proves that this is the folder the profiles use.
  await hanging
  await assert.rejects(run(job('<p>'), { browser: chromium('/does/not/exist') }), /Cannot start browser/)
  assert.equal(profiles(), 0)
})
