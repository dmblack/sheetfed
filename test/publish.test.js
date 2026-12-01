// Run with: BROWSER=/usr/bin/chromium npm test   (also needs pdftotext and pdftoppm from Poppler)
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { createSocket } from 'node:dgram'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { chromium } from '../src/chromium.js'
import { environmentPolicy, PolicyError, publish } from '../src/publish.js'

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
  const real = await run(job('<p>'))
  let evaluated
  let closed = 0
  const fake = (stuck) => async () => ({
    on: (name, listener) => events.set(name, listener),
    close: async () => { closed += 1 },
    send: async (method) => {
      if (method === stuck) return new Promise(() => {})
      if (method === 'Page.navigate') setImmediate(() => events.get('Page.loadEventFired')())
      if (method === 'Runtime.evaluate') return { result: { value: evaluated } }
      if (method === 'Page.printToPDF') return { data: real.toString('base64') }
      return {}
    }
  })
  evaluated = { pages: [], problems: [], links: [], notes: 0, length: 0 }
  assert.ok((await run(job('<p>'), { browser: fake() })).equals(real))
  await assert.rejects(run(job('<p>'), { browser: fake('Page.printToPDF'), timeout: 200 }), /timed out/)
  assert.equal(closed, 2)
  await assert.rejects(run(job('<p>'), { browser: '/usr/bin/chromium' }), /browser function/)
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

test('the time limit covers policies, connecting and finishers', async () => {
  const never = () => new Promise(() => {})
  const timesOut = async (options, limit = 300) => {
    const start = Date.now()
    await assert.rejects(run(job('<p>'), { timeout: limit, ...options }), /timed out after/)
    assert.ok(Date.now() - start < limit + 4000)
  }
  await timesOut({ policies: [never] })
  await timesOut({ browser: never })
  const finisher = { name: 'stuck', run: never }
  await timesOut({ finishers: [finisher] }, 3000)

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
  let cleaned = false
  const polite = {
    name: 'polite',
    run: (pdf, copy, read, signal) => new Promise((_, reject) => signal.addEventListener('abort', () => {
      setTimeout(() => { cleaned = /timed out/.test(signal.reason.message); reject(new Error('stopped')) }, 200)
    }))
  }
  await timesOut({ finishers: [polite] }, 3000)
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
