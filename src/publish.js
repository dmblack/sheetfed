import { extname } from 'node:path'
import { findLostContent } from './guard.js'
import { JobError, reader, requireSpace, validate } from './job.js'
import { environmentPolicy } from './markings/environment-policy.js'
import { createMarkings } from './markings/markings.js'
import { applyPolicies, PolicyError } from './policy.js'

export { createMarkings, environmentPolicy, JobError, PolicyError }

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
 * files      Other files to supply, by the name the job uses: { 'house.css': path or Uint8Array }.
 * markings   Function that turns job.markings into { header, footer, top, bottom }, or null for none.
 *            header and footer are HTML. top and bottom are the space they need, in millimetres.
 * policies   Functions that can refuse the job. Replaces the default, the optional environment policy.
 * finishers  [{ name, handles, run(pdf, job, read, signal) }], run in order on the printed PDF.
 * signal     Optional AbortSignal that stops the job and still closes the browser.
 */
export async function publish(input, { browser, root, files, markings = createMarkings(), policies = [environmentPolicy()], finishers = [], timeout = 120_000, signal }) {
  if (typeof browser !== 'function' || !root) throw new Error('A browser function and a root folder are required.')
  const job = structuredClone(input)
  validate(job)
  await applyPolicies(policies, job)
  const bands = composeMarkings(markings, job)
  requireFinishers(job.target, finishers)
  const read = await reader(root, files)

  let pdf = await print(job, { browser, read, bands, timeout, signal })
  if (job.target.date) pdf = setDates(pdf, job.target.date)
  for (const { name, run } of finishers) {
    pdf = Buffer.from(await run(pdf, structuredClone(job), read, signal))
    signal?.throwIfAborted()
    if (!pdf.subarray(0, 5).equals(Buffer.from('%PDF-'))) throw new Error(`Finisher "${name}" did not return a PDF.`)
  }
  return pdf
}

function composeMarkings(markings, job) {
  let bands
  try {
    bands = markings(structuredClone(job.markings))
  } catch (error) {
    throw new JobError(error.message, { cause: error })
  }
  // Never silently leave out requested markings, or print them without reserving space.
  if (bands === null && !Object.keys(job.markings ?? {}).length) return null
  const { header, footer, top, bottom } = bands ?? {}
  if (![header, footer].every((html) => typeof html === 'string') || ![top, bottom].every((space) => space >= 0)) {
    throw new JobError('The marking function did not return header, footer, top and bottom.')
  }
  requireSpace(job.page, bands)
  return { header, footer }
}

// Chromium cannot add attachments. Refuse the job rather than silently leave them out.
function requireFinishers({ attachments = [] }, finishers) {
  if (attachments.length && !finishers.some(({ handles = [] }) => handles.includes('attachments'))) {
    throw new JobError('target.attachments needs a finisher that handles "attachments".')
  }
}

// The time limit is here so that it applies to any supplied browser, once it has connected.
async function print(job, { browser, read, bands, timeout, signal }) {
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
    return await Promise.race([render(job, connection, read, bands), stopped])
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', abort)
    await connection.close()
  }
}

async function render(job, { send, on }, read, bands) {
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
    pageCss: pageCss(job.page, bands)
  })})`)
  for (const path of scripts) await evaluate(`${await read(path)}\n;undefined`)
  await evaluate('Promise.resolve(window.publishReady).then(() => document.fonts.ready).then(() => undefined)')
  check()

  const lost = await findLostContent(page, evaluate)
  check()
  if (lost.length) {
    const more = lost.length > 10 ? `\n  and ${lost.length - 10} more` : ''
    throw new JobError(`Some content could be lost or hard to read:\n  ${lost.slice(0, 10).join('\n  ')}${more}`)
  }

  const { data } = await page('Page.printToPDF', {
    printBackground: true,
    preferCSSPageSize: true,
    generateTaggedPDF: true,
    generateDocumentOutline: true,
    displayHeaderFooter: Boolean(bands),
    headerTemplate: bands?.header ?? '',
    footerTemplate: bands?.footer ?? ''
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
function pageCss({ size, orientation, margins, border, padding, numbers } = {}, bands) {
  const rules = [
    (size || orientation) && `size: ${[size, orientation].filter(Boolean).join(' ')};`,
    margins && `margin: ${margins}${bands ? ' !important' : ''};`,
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
