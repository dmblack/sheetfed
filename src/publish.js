import { extname } from 'node:path'
import { JobError, reader, validate } from './job.js'
import { composeMarkings, MarkingError } from './markings.js'

export { JobError, MarkingError }

const ORIGIN = 'https://document.invalid'
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml'
}
const url = (path) => `${ORIGIN}/${path.split('/').map(encodeURIComponent).join('/')}`

/**
 * Publishes one HTML document and returns the PDF bytes.
 *
 * browser    Function that returns a new DevTools connection: { send, on, close }. See chromium.js.
 *            send(method, params, sessionId) returns a promise. on(method, listener) receives event params.
 *            close() ends the browser, rejects unfinished calls and resolves when cleanup is done.
 * root       Folder that every path in the job is relative to and confined to.
 * finishers  [{ name, handles, run(pdf, job, read, signal) }], run in order on the printed PDF.
 * signal     Optional AbortSignal that stops the job and still closes the browser.
 * strict     Turns strict markings on. STRICT_MARKINGS in env can also turn it on; neither turns it off.
 */
export async function publish(input, { browser, root, finishers = [], env = process.env, strict = false, timeout = 120_000, signal }) {
  if (typeof browser !== 'function' || !root) throw new Error('A browser function and a root folder are required.')
  const job = structuredClone(input)
  validate(job)
  const band = composeMarkings(job.markings, env, strict)
  requireFinishers(job.target, finishers)
  const read = await reader(root)

  let pdf = await print(job, { browser, read, band, timeout, signal })
  if (job.target.date) pdf = setDates(pdf, job.target.date)
  for (const { name, run } of finishers) {
    pdf = Buffer.from(await run(pdf, structuredClone(job), read, signal))
    signal?.throwIfAborted()
    if (!pdf.subarray(0, 5).equals(Buffer.from('%PDF-'))) throw new Error(`Finisher "${name}" did not return a PDF.`)
  }
  return pdf
}

// Chromium cannot do these itself. Refuse the job rather than silently leave them out.
function requireFinishers({ attachments = [], conformance }, finishers) {
  const needed = [attachments.length && 'attachments', conformance && 'conformance'].filter(Boolean)
  for (const feature of needed) {
    if (!finishers.some(({ handles = [] }) => handles.includes(feature))) {
      throw new JobError(`target.${feature} needs a finisher that handles "${feature}".`)
    }
  }
}

// The time limit is here so that it applies to any supplied browser, once it has connected.
async function print(job, { browser, read, band, timeout, signal }) {
  signal?.throwIfAborted()
  const connection = await browser()
  let timer
  let abort
  const stopped = new Promise((_, reject) => {
    abort = () => reject(signal.reason)
    signal?.addEventListener('abort', abort)
    timer = setTimeout(() => reject(new Error(`Publishing timed out after ${timeout} ms.`)), timeout)
  })
  try {
    signal?.throwIfAborted() // It may have been stopped while the browser was connecting.
    return await Promise.race([render(job, connection, read, band), stopped])
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', abort)
    await connection.close()
  }
}

async function render(job, { send, on }, read, band) {
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' })
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true })
  const page = (method, params) => send(method, params, sessionId)
  const problems = []

  const evaluate = async (expression) => {
    const { result, exceptionDetails: error } = await page('Runtime.evaluate', {
      expression, awaitPromise: true, returnByValue: true
    })
    if (error) throw new Error(`Error in page: ${error.exception?.description ?? error.exception?.value ?? error.text}`)
    return result.value
  }

  // Every request is answered from the job folder or refused.
  on('Fetch.requestPaused', async ({ requestId, request }) => {
    try {
      const { origin, pathname } = new URL(request.url)
      if (origin !== ORIGIN) throw new Error('not a supplied file')
      // Chromium asks for this by itself, so it is not a missing file.
      if (pathname === '/favicon.ico') return await page('Fetch.fulfillRequest', { requestId, responseCode: 204 })
      const path = decodeURIComponent(pathname.slice(1))
      const body = (await read(path)).toString('base64')
      const type = TYPES[extname(path).toLowerCase()]
      await page('Fetch.fulfillRequest', {
        requestId, body, responseCode: 200,
        responseHeaders: type ? [{ name: 'Content-Type', value: type }] : []
      })
    } catch (error) {
      problems.push(`${request.url} (${error.message})`)
      await page('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' }).catch(() => {})
    }
  })
  const check = () => {
    if (problems.length) throw new Error(`Could not load:\n  ${problems.join('\n  ')}`)
  }

  await page('Page.enable')
  await page('Fetch.enable', { patterns: [{ urlPattern: '*' }] })
  const loaded = new Promise((resolve) => on('Page.loadEventFired', resolve))
  const { errorText } = await page('Page.navigate', { url: url(job.document) })
  check()
  if (errorText) throw new Error(`Could not open ${job.document}: ${errorText}`)
  await Promise.race([loaded, evaluate('new Promise((done) => document.readyState === "complete" ? done() : addEventListener("load", () => done()))')])

  const { fonts = [], styles = [], scripts = [], style = {} } = job
  await evaluate(`(${prepare})(${JSON.stringify({
    fonts: fonts.map((font) => ({ ...font, source: url(font.source) })),
    styles: styles.map(url),
    style,
    pageCss: pageCss(job.page, band)
  })})`)
  for (const path of scripts) await evaluate(`${await read(path)}\n;undefined`)
  await evaluate('Promise.resolve(window.publishReady).then(() => document.fonts.ready).then(() => undefined)')
  check()

  const { data } = await page('Page.printToPDF', {
    printBackground: true,
    preferCSSPageSize: true,
    generateTaggedPDF: true,
    generateDocumentOutline: true,
    displayHeaderFooter: Boolean(band),
    headerTemplate: band ?? '',
    footerTemplate: band ?? ''
  })
  check()
  return Buffer.from(data, 'base64')
}

// Runs inside the page. Order: document CSS, supplied stylesheets, then the job's page settings.
async function prepare({ fonts, styles, style, pageCss }) {
  for (const { family, source, weight = 'normal', style = 'normal' } of fonts) {
    const face = new FontFace(family, `url("${source}")`, { weight, style })
    document.fonts.add(await face.load())
  }
  for (const [name, value] of Object.entries(style)) {
    const property = `--${name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}`
    document.documentElement.style.setProperty(property, value)
  }
  for (const href of styles) {
    await new Promise((resolve, reject) => {
      const link = Object.assign(document.createElement('link'), { rel: 'stylesheet', href })
      link.onload = resolve
      link.onerror = () => reject(new Error(`Could not load ${href}`))
      document.head.append(link)
    })
  }
  const sheet = document.createElement('style')
  sheet.textContent = pageCss
  document.head.append(sheet)
}

// Chromium draws the bands without reserving space, so a marked job's margins override ordinary CSS.
function pageCss({ size, orientation, margins, border, padding, numbers } = {}, band) {
  const rules = [
    (size || orientation) && `size: ${[size, orientation].filter(Boolean).join(' ')};`,
    margins && `margin: ${margins}${band ? ' !important' : ''};`,
    border && `border: ${border};`,
    padding && `padding: ${padding};`,
    numbers && '@bottom-right { content: counter(page) " / " counter(pages); }'
  ]
  return `@page { ${rules.filter(Boolean).join(' ')} }`
}

// Chromium writes the current time. The replacement is the same length, so PDF offsets stay valid.
function setDates(pdf, date) {
  const stamp = `(D:${date.replace(/\D/g, '')}+00'00')`
  let count = 0
  const changed = pdf.toString('latin1').replace(/(\/(?:Creation|Mod)Date )\(D:\d{14}\+00'00'\)/g, (_, key) => {
    count += 1
    return key + stamp
  })
  if (count !== 2) throw new Error(`Expected 2 PDF dates from Chromium but found ${count}.`)
  return Buffer.from(changed, 'latin1')
}
