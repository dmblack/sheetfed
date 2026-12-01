// Run with: BROWSER=/usr/bin/chromium npm test   (also needs pdftotext and pdftoppm from Poppler)
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { chromium } from '../src/chromium.js'
import { createMarkings, environmentPolicy, PolicyError, publish } from '../src/publish.js'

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
const pages = (pdf) => execFileSync('pdftotext', ['-layout', '-', '-'], { input: pdf }).toString().split('\f').slice(0, -1)

/** Counts red pixels in the top and bottom 8% of page one. Extracted text alone can be hidden. */
function redBands(pdf) {
  const ppm = execFileSync('pdftoppm', ['-r', '50', '-f', '1', '-l', '1', '-singlefile', '-'], { input: pdf, maxBuffer: 1e8 })
  const header = /^P6\s+(\d+)\s+(\d+)\s+255\s/.exec(ppm.subarray(0, 50).toString('latin1'))
  const [width, height] = [Number(header[1]), Number(header[2])]
  const count = (from, to) => {
    let red = 0
    for (let i = header[0].length + from * width * 3; i < header[0].length + to * width * 3; i += 3) {
      if (ppm[i] > 150 && ppm[i + 1] < 150 && ppm[i + 2] < 150) red += 1
    }
    return red
  }
  return [count(0, Math.floor(height * 0.08)), count(Math.floor(height * 0.92), height)]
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
  assert.throws(() => check({ classification: 'SECRET' }, {}, true), /not allowed/)
  for (const on of ['true', 'yes', 'on']) assert.throws(() => check({}, { STRICT_MARKINGS: on }, false))
  for (const off of [undefined, '', '0', 'false']) check({ classification: 'ANY' }, { STRICT_MARKINGS: off })
})

test('markings can be restyled or replaced, and must reserve their space', async () => {
  const create = createMarkings({ css: '.markings { color: green }', space: 25, maxLength: 5 })
  const made = create({ classification: '<img>' })
  assert.match(made.header, /color: green.*&#60;img&#62;/)
  assert.deepEqual([made.top, made.bottom], [25, 25])
  assert.throws(() => create({ classification: 'TOO LONG' }), /up to 5 characters/)
  assert.throws(() => create({ other: 'x' }), /Unknown field: markings\.other/)
  assert.equal(create(undefined), null)
  for (const options of [{ css: '</style><b>' }, { css: 1 }, { space: 0 }, { space: NaN }, { maxLength: 0 }]) {
    assert.throws(() => createMarkings(options))
  }

  const input = job('<p>x', { page: { margins: '20mm' }, markings: { level: 'RED' } })
  const custom = ({ level }) => ({ header: `<span style="font-size:10px">TOP-${level}</span>`, footer: '', top: 20, bottom: 0 })
  assert.match(pages(await run(input, { markings: custom }))[0], /TOP-RED/)
  await assert.rejects(run(input), /Unknown field: markings\.level/)
  await assert.rejects(run(input, { markings: (value) => ({ ...custom(value), top: 21 }) }), /at least 21mm at the top/)
  await assert.rejects(run(input, { markings: () => null }), /did not return/)
  await assert.rejects(run(input, { markings: () => ({ header: 'x', footer: 'x' }) }), /did not return/)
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

test('document CSS cannot cover or remove the markings', async () => {
  const head = '<style>@page{size:A4;margin:0!important;@top-center{content:"X"!important}} *{color:white!important}</style>'
  const cover = '<div data-sheetfed-allow-hidden style="position:fixed;inset:0;background:white;z-index:2147483647"></div>'
  const marked = await run(job(`<p>x${cover}`, { markings: { classification: 'SECRET' }, page: { margins: '15mm' } }, head))
  const unmarked = await run(job(`<p>x${cover}`, {}, head))
  for (const red of redBands(marked)) assert.ok(red > 10, `only ${red} red pixels`)
  assert.deepEqual(redBands(unmarked), [0, 0])
})

test('content stays clear of the markings', async () => {
  const long = 'W'.repeat(80)
  const input = job('<p>CONTENT</p>'.repeat(120), {
    page: { size: 'A4', margins: '15mm' }, markings: { classification: long, handling: long }
  }, '<style>@page { margin: 0 }</style>')
  const bbox = execFileSync('pdftotext', ['-bbox', '-', '-'], { input: await run(input) }).toString()
  const words = [...bbox.matchAll(/yMin="([\d.]+)".*?yMax="([\d.]+)">(\w+)</g)].map(([, top, bottom, word]) => ({ top: +top, bottom: +bottom, word }))
  const bands = words.filter(({ word }) => /^W+$/.test(word))
  const content = words.filter(({ word }) => word === 'CONTENT')
  const lowestHeader = Math.max(...bands.filter(({ top }) => top < 400).map(({ bottom }) => bottom))
  const highestFooter = Math.min(...bands.filter(({ top }) => top > 400).map(({ top }) => top))
  assert.equal(content.length, 120)
  assert.ok(content.every(({ top, bottom }) => top > lowestHeader && bottom < highestFooter), `${lowestHeader} ${highestFooter}`)
  for (const margins of [undefined, '10mm', '20mm 20mm 5mm', '20%', 'auto']) {
    await assert.rejects(run({ ...input, page: { margins } }), /at least 15mm/)
  }
  await assert.rejects(run({ ...input, markings: { classification: 'W'.repeat(81) } }), /Invalid markings/)
  await assert.rejects(run({ ...input, markings: { classification: 'A\nB' } }), /Invalid markings/)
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

test('missing, outside, remote and broken files stop publishing', async () => {
  symlinkSync('/etc/hostname', join(root, 'link.txt'))
  writeFileSync(join(root, 'bad.woff2'), 'not a font')
  await assert.rejects(run(job('<img src="missing.png">')), /missing\.png/)
  await assert.rejects(run(job('<img src="link.txt">')), /Outside the job folder/)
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
    await assert.rejects(run(job('<p>', { scripts: ['net.js'] }), { timeout: 10_000 }), /ATTEMPTS blocked,blocked,blocked,finished/)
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
  await bad({ target: { type: 'docx' } }, /target\.type/)
  await bad({ target: { type: 'pdf', conformance: 'PDF/A-2b' } }, /Unknown field: target\.conformance/)
})

test('any connection can be supplied, and it is always closed', async () => {
  const events = new Map()
  let closed = 0
  const fake = (stuck) => async () => ({
    on: (name, listener) => events.set(name, listener),
    close: async () => { closed += 1 },
    send: async (method) => {
      if (method === stuck) return new Promise(() => {})
      if (method === 'Page.navigate') setImmediate(() => events.get('Page.loadEventFired')())
      if (method === 'Runtime.evaluate') return { result: { value: [] } }
      if (method === 'Page.printToPDF') return { data: Buffer.from('%PDF-fake').toString('base64') }
      return {}
    }
  })
  assert.equal((await run(job('<p>'), { browser: fake() })).toString(), '%PDF-fake')
  await assert.rejects(run(job('<p>'), { browser: fake('Page.printToPDF'), timeout: 200 }), /timed out/)
  assert.equal(closed, 2)
  await assert.rejects(run(job('<p>'), { browser: '/usr/bin/chromium' }), /browser function/)
})

test('times out, reports a bad browser and cleans up', async () => {
  // A private temporary folder keeps profiles from other tests out of the count.
  const temp = mkdtempSync(join(root, 'tmp-'))
  const { TMPDIR } = process.env
  process.env.TMPDIR = temp
  after(() => { if (TMPDIR === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = TMPDIR })
  const profiles = () => readdirSync(temp).filter((name) => name.startsWith('sheetfed-')).length
  writeFileSync(join(root, 'hang.js'), 'window.publishReady = new Promise(() => {})')
  const hanging = assert.rejects(run(job('<p>', { scripts: ['hang.js'] }), { timeout: 4000 }), /timed out/)
  await new Promise((resolve) => setTimeout(resolve, 2000))
  assert.equal(profiles(), 1) // Proves that this is the folder the profiles use.
  await hanging
  await assert.rejects(run(job('<p>'), { browser: chromium('/does/not/exist') }), /Cannot start browser/)
  assert.equal(profiles(), 0)
})
