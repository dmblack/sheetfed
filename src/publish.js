import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { basename, extname } from 'node:path'
import { findMissingCharacters } from './characters.js'
import { publishDocBook } from './docbook.js'
import { changesPageCounter, findUnsupported } from './features.js'
import { findLostContent, readPageKinds } from './guard.js'
import { isDocBook, JobError, reader, refuseAll, validate } from './job.js'
import { environmentPolicy } from './markings/environment-policy.js'
import { createMarkings } from './markings/markings.js'
import { addMetadata, describe } from './metadata.js'
import { readPdf } from './pdf.js'
import { applyPolicies, PolicyError } from './policy.js'
import { addReferences } from './references.js'
import { matchText } from './text.js'
import { findHiddenText } from './visible.js'
import { untilStopped } from './stop.js'
import { VERSION } from './version.js'

export { createMarkings, environmentPolicy, isDocBook, JobError, PolicyError }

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
 * Publishes one DocBook 5 document (.xml or .dbk) with Apache FOP, or one HTML document with Chromium, and returns
 * the PDF bytes.
 *
 * fop        For DocBook: the tools that publish it, from fop() in fop.js. See docbook.js.
 * stylesheets  For DocBook: XSL stylesheets that customise the DocBook XSL stylesheets, as paths or Uint8Arrays.
 *            They are code, with the access of whoever runs Sheetfed, so they come from the caller, never from the
 *            job. They are imported in order, after the job's styles.
 * browser    For HTML: function that returns a new DevTools connection: { send, on, close }. See chromium.js.
 *            send(method, params, sessionId) returns a promise. on(method, listener) receives event params.
 *            close() ends the browser, rejects unfinished calls and resolves when cleanup is done.
 * root       Folder that every path in the job is relative to and confined to.
 * files      Other files to supply, by the name the job uses: { 'house.css': path or Uint8Array }.
 * markings   Function that turns job.markings into page margin boxes, or null for none:
 *            { page name: { box name: { CSS property: value } } }. The name '' is for all other pages.
 * policies   Functions that can refuse the job. Replaces the default, the optional environment policy.
 * finishers  [{ name, handles, run(pdf, job, read, signal) }], run in order on the printed PDF.
 *            Sheetfed's own content and layout checks apply before these run. For final-artifact checks, put a
 *            validating finisher last, after every converter and attachment step. See examples/finishers/command.js.
 * timeout    Time limit for the whole job, including policies and finishers, in milliseconds.
 * signal     Optional AbortSignal that stops the job and still closes the browser.
 */
export async function publish(input, options) {
  return (await run(input, options, false)).pdf
}

/**
 * Publishes a DocBook document like publish, and also returns where each part of the document with an id is
 * printed, so that a program can find the part at a point on a page, and the pages as FOP laid them out:
 * { pdf, layout: { pages, regions, structure }, intermediate, glyphs, resources }.
 *
 * pages    [{ page, width, height, marking }], with pages numbered from 1 and sizes in points. marking is the
 *          name in markings.pages that the page is marked with, or null for the usual marking or none.
 * regions  [{ id, page, x, y, width, height, lines: [{ x, y, width, height }] }]: for each xml:id of the document,
 *          the box around its text on each page that has some, and the box around each of its lines there. They
 *          are in points from the top left of the page. A part that continues on another page has a region on each.
 * structure      { [place]: id }: for each foi:struct-ref in intermediate, the nearest xml:id of the document around
 *                the text or image that refers to it.
 * intermediate   The bytes of FOP's intermediate format, as FOP wrote them: the pages that the PDF was made from,
 *                with every piece of text, its font and position, and every border, rule and image. Its text is
 *                checked against the finished PDF, character by character. Images are named by their paths in the
 *                job. It has no dates, so the same job gives the same bytes.
 * glyphs         [[[[x, advance] or null]]]: for each page, for each <text> element of intermediate on that page, in
 *                order, for each character of its text, where its glyph is printed in the PDF. x is where the glyph
 *                starts and advance how far it goes, in millipoints, in the text element's own coordinates, as its
 *                x attribute is. White space is null. A program can place each glyph without reading the font.
 * resources      { fonts: [{ id, family, style, weight, name, sha256, bytes }], images: [{ id, mediaType, sha256,
 *                bytes }] }: the files that the pages use. A font's id is how intermediate names it, by family,
 *                style and weight, such as "Liberation Serif,italic,400", and name is its PostScript name, as the PDF
 *                names it. An image's id is the relative path that intermediate names, including the managed
 *                watermark when used. Each font is supplied by the job or the tools and checked against
 *                the fonts in the PDF.
 *
 * The layout is of the PDF before the finishers run. Only text is in a region, not borders, backgrounds or images,
 * and text that the stylesheets add, such as a list number, is in the region of the part it is printed in. If the
 * PDF does not have the same text as the pages that FOP laid out, the job is refused.
 */
export async function publishWithLayout(input, options) {
  return run(input, options, true)
}

async function run(input, { timeout = 120_000, signal, ...options }, layout) {
  if (!(Number.isFinite(timeout) && timeout > 0)) throw new Error('timeout must be a number of milliseconds above 0.')
  const limit = new AbortController()
  const timer = setTimeout(() => limit.abort(new Error(`Publishing timed out after ${timeout / 1000} seconds.`)), timeout)
  try {
    return await publishJob(input, options, signal ? AbortSignal.any([signal, limit.signal]) : limit.signal, layout)
  } finally {
    clearTimeout(timer)
  }
}


async function publishJob(input, { fop, browser, root, files, stylesheets = [], markings = createMarkings(), policies = [environmentPolicy()], finishers = [] }, signal, layout) {
  const docbook = isDocBook(input)
  if (layout && !docbook) throw new Error('Where each part is printed can only be given for a DocBook document.')
  if (stylesheets.length && !docbook) throw new Error('XSL stylesheets can only be used with a DocBook document.')
  if (docbook && !fop) throw new Error('This document is DocBook, so the FOP tools are required.')
  if (!docbook && typeof browser !== 'function') throw new Error('This document is HTML, so a browser function is required.')
  if (!root) throw new Error('A root folder is required.')
  const job = structuredClone(input)
  validate(job)
  /** PDF/A requests must have an independent final-artifact validator before publishing starts. */
  if (job.target.conformance && typeof fop?.validatePdfA !== 'function') {
    throw new Error('PDF/A publishing requires veraPDF in the FOP tools configuration.')
  }
  await untilStopped(signal, () => applyPolicies(policies, job))
  const marks = composeMarkings(markings, job)
  requireFinishers(job.target, finishers)
  const read = await reader(root, files)

  let pdf
  let laidOut
  if (docbook) {
    const supplied = await Promise.all(stylesheets.map(async (stylesheet, index) => {
      const bytes = typeof stylesheet === 'string' ? await readFile(stylesheet) : stylesheet
      if (!(bytes instanceof Uint8Array)) throw new Error('Each of stylesheets must be a path or a Uint8Array.')
      return { name: typeof stylesheet === 'string' ? basename(stylesheet) : `stylesheet-${index + 1}`, bytes }
    }))
    const published = await untilStopped(signal, () => publishDocBook(job, { tools: fop, read, marks, signal, layout, stylesheets: supplied.map(({ bytes }) => bytes) }), 0)
    laidOut = published.layout && { layout: published.layout, intermediate: published.intermediate, glyphs: published.glyphs, resources: published.resources }
    pdf = setFopFileId(job.target.date ? setFopDates(published.pdf, job.target.date, job.target.conformance) : published.pdf)
    const tools = `${published.tools.fop}; ${published.tools.saxon}; DocBook XSL ${published.tools.docbookXsl}; Java ${published.tools.java}`
    pdf = addMetadata(pdf, {
      producer: job.target.conformance ? undefined : `Sheetfed ${VERSION}; ${published.tools.fop}`,
      details: describe(job, {
        version: VERSION, tools, hashes: published.hashes, images: published.images,
        stylesheets: supplied.map(({ name, bytes }) => ({ name, hash: createHash('sha256').update(bytes).digest('hex') }))
      })
    })
  } else {
    const printed = await print(job, { browser, read, marks, signal })
    pdf = job.target.date ? setDates(printed.pdf, job.target.date) : printed.pdf
    pdf = addMetadata(pdf, {
      producer: `Sheetfed ${VERSION}; ${printed.browser.product}`,
      details: describe(job, { version: VERSION, browser: `${printed.browser.product} ${printed.browser.revision}`, hashes: printed.hashes })
    })
  }
  for (const { name, run } of finishers) {
    pdf = Buffer.from(await untilStopped(signal, () => run(pdf, structuredClone(job), read, signal)))
    if (!pdf.subarray(0, 5).equals(Buffer.from('%PDF-'))) throw new Error(`Finisher "${name}" did not return a PDF.`)
  }
  /** Validate exactly the bytes to be returned, after metadata and every finisher. */
  if (job.target.conformance) await untilStopped(signal, () => fop.validatePdfA(pdf, job.target.conformance, signal), 0)
  return layout ? { pdf, ...laidOut } : { pdf }
}

const BOX = /^((top|bottom)-(left-corner|left|center|right|right-corner)|(left|right)-(top|middle|bottom))$/

function composeMarkings(markings, job) {
  let pages
  try {
    pages = markings(structuredClone(job.markings))
  } catch (error) {
    throw new JobError(error.message, { cause: error })
  }
  // Never silently leave out requested markings, or leave some pages without one.
  if (pages === null && !Object.keys(job.markings ?? {}).length) return null
  const isValid = pages?.[''] && Object.entries(pages).every(([name, boxes]) =>
    /^([a-z][a-z0-9_-]*)?$/i.test(name) && name.toLowerCase() !== 'auto' && Object.keys(boxes).length
    && Object.entries(boxes).every(([box, style]) => BOX.test(box) && style.content
      && Object.entries(style).every(([property, value]) =>
        /^-?[a-z-]+$/.test(property) && typeof value === 'string' && value && !/[;{}<>@!]|\/\*/.test(value))))
  if (!isValid) throw new JobError('The marking function returned invalid page names, boxes or styles.')
  return pages
}

// Resets each box first, so that styles from the document cannot change its marking. The reset also removes
// each box's usual alignment, so that is put back before the marking's own style.
function markingCss(pages) {
  return Object.entries(pages).map(([name, boxes]) => `@page ${name} { ${Object.entries(boxes).map(([box, style]) => {
    const all = { all: 'initial', ...boxAlignment(box), ...style, '-webkit-text-fill-color': 'currentcolor', '-webkit-text-security': 'none' }
    return `@${box} { ${Object.entries(all).map(([property, value]) => `${property}: ${value} !important;`).join(' ')} }`
  }).join(' ')} }`).join('\n')
}

// Quirks mode changes how tables, spacing and some CSS are laid out, usually because a doctype was left out.
// Limited quirks mode is allowed, because it only changes line heights around images in table cells.
async function refuseQuirksMode(job, evaluate) {
  if (job.allowQuirksMode) return
  const { mode, doctype } = await evaluate('({ mode: document.compatMode, doctype: document.doctype ? `<!DOCTYPE ${document.doctype.name}${document.doctype.publicId ? ` PUBLIC "${document.doctype.publicId}"` : ""}>` : "no doctype" })')
  if (mode === 'BackCompat') {
    throw new JobError(`${job.document} would be laid out in quirks mode (${doctype}), which changes how tables, spacing and some CSS are printed. ` +
      'Start it with <!DOCTYPE html>, or set "allowQuirksMode": true in the job.')
  }
}

/**
 * Validates supplied text and returns its Content-Type without changing the bytes served to the browser.
 * @param {string} path Job-relative filename whose extension selects a known media type.
 * @param {Uint8Array} bytes Original resource bytes.
 * @returns {string|undefined} Media type with the detected charset, or undefined for an unknown extension.
 */
function textType(path, bytes) {
  const extension = extname(path).toLowerCase()
  const type = TYPES[extension]
  if (!type?.endsWith('charset=utf-8')) return type
  return type.replace('utf-8', decodeText(bytes, { html: extension === '.html' }).encoding)
}

/**
 * Decodes text once using its byte order mark, optional HTML declaration, or strict UTF-8 by default.
 * @param {Uint8Array} bytes Exact byte view to validate and decode.
 * @param {object} [options] Content-specific encoding rules.
 * @param {boolean} [options.html=false] Also honor HTML's declared encoding and UTF-16-without-BOM rule.
 * @returns {{text: string, encoding: string}} Decoded text and canonical encoding used for it.
 * @throws {Error} If the encoding is unsupported or bytes are malformed in the selected encoding.
 */
function decodeText(bytes, { html = false } = {}) {
  const head = Buffer.from(bytes.subarray(0, 1024)).toString('latin1')
  const mark = [['\xef\xbb\xbf', 'utf-8'], ['\xfe\xff', 'utf-16be'], ['\xff\xfe', 'utf-16le']].find(([bom]) => head.startsWith(bom))?.[1]
  const declared = !mark && html ? declaredEncoding(head) : undefined
  let decoder
  try {
    decoder = new TextDecoder(mark ?? declared ?? 'utf-8', { fatal: true })
  } catch {
    throw new Error(`declares the encoding "${declared}", which is not supported. Save it as UTF-8.`)
  }
  // A declared UTF-16 encoding without a byte order mark means UTF-8 in HTML.
  if (!mark && decoder.encoding.startsWith('utf-16')) decoder = new TextDecoder('utf-8', { fatal: true })
  try {
    return { text: decoder.decode(bytes), encoding: decoder.encoding }
  } catch {
    throw new Error(declared
      ? `is not valid ${decoder.encoding}, the encoding it declares. Save it as UTF-8, or declare its real encoding.`
      : mark ? `is not valid ${decoder.encoding}, the encoding indicated by its byte order mark. Save it as UTF-8.`
        : `is not valid UTF-8${html ? ' and does not declare another encoding' : ''}. Save it as UTF-8.`)
  }
}

// Finds the encoding an HTML file declares with <meta> or an XML declaration. Two different ones are refused.
function declaredEncoding(head) {
  const text = head.replace(/<!--[^]*?(-->|$)/g, '')
  const meta = text.match(/<meta\b[^>]*?\bcharset\s*=\s*["']?\s*([^\s"';>/]+)/i)?.[1]
  const xml = text.match(/^\s*<\?xml\b[^>]*?\bencoding\s*=\s*["']([^"']+)["']/)?.[1]
  const name = (label) => { try { return new TextDecoder(label).encoding } catch { return label.toLowerCase() } }
  if (meta && xml && name(meta) !== name(xml)) throw new Error(`declares two encodings, "${meta}" and "${xml}".`)
  return meta ?? xml
}

// The alignment that CSS Paged Media gives each margin box by default.
function boxAlignment(box) {
  const [, edge, place] = box.match(/^(top|bottom|left|right)-(.+)$/)
  if (edge === 'left' || edge === 'right') return { 'text-align': 'center', 'vertical-align': place }
  const textAlign = { 'left-corner': 'right', left: 'left', center: 'center', right: 'right', 'right-corner': 'left' }[place]
  return { 'text-align': textAlign, 'vertical-align': 'middle' }
}

// Chromium cannot add attachments. Refuse the job rather than silently leave them out.
function requireFinishers({ attachments = [] }, finishers) {
  if (attachments.length && !finishers.some(({ handles = [] }) => handles.includes('attachments'))) {
    throw new JobError('target.attachments needs a finisher that handles "attachments".')
  }
}

async function print(job, { browser, read, marks, signal }) {
  signal.throwIfAborted()
  const connecting = (async () => browser())()
  let connection
  try {
    connection = await untilStopped(signal, () => connecting)
  } catch (error) {
    // If it connects after the job has stopped, it still has to be closed.
    connecting.then((late) => late.close()).catch(() => {})
    throw error
  }
  try {
    // Closing the browser stops the work, so there is no need to wait for it first.
    return await untilStopped(signal, () => render(job, connection, read, marks), 0)
  } finally {
    let timer
    await Promise.race([connection.close(), new Promise((resolve) => { timer = setTimeout(resolve, 10_000) })])
    clearTimeout(timer)
  }
}

async function render(job, { send, on }, read, marks) {
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' })
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true })
  const page = (method, params) => send(method, params, sessionId)
  const problems = []
  const { product = 'unknown browser', revision = 'unknown revision' } = await send('Browser.getVersion')
  // The SHA-256 of each file as it was supplied, for the metadata.
  const hashes = new Map()
  const record = (path, bytes) => { if (!hashes.has(path)) hashes.set(path, createHash('sha256').update(bytes).digest('hex')) }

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
      const bytes = await read(path)
      record(path, bytes)
      const body = Buffer.from(bytes).toString('base64')
      const type = textType(path, bytes)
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

  const sheets = []
  on('CSS.styleSheetAdded', ({ header }) => sheets.push(header.styleSheetId))

  await page('Page.enable')
  await page('Fetch.enable', { patterns: [{ urlPattern: '*' }] })
  // WebRTC bypasses request interception. Remove it from every frame, whichever browser is used.
  await page('Page.addScriptToEvaluateOnNewDocument', {
    source: 'for (const name of ["RTCPeerConnection", "webkitRTCPeerConnection"]) delete globalThis[name]'
  })
  const loaded = new Promise((resolve) => on('Page.loadEventFired', resolve))
  const { errorText } = await page('Page.navigate', { url: url(job.document) })
  check()
  if (errorText) throw new Error(`Could not open ${job.document}: ${errorText}`)
  await Promise.race([loaded, evaluate('new Promise((done) => document.readyState === "complete" ? done() : addEventListener("load", () => done()))')])
  await refuseQuirksMode(job, evaluate)

  const { fonts = [], styles = [], scripts = [], style = {} } = job
  try {
    await evaluate(`(${prepare})(${JSON.stringify({
      fonts: fonts.map((font) => ({ ...font, source: url(font.source) })),
      styles: styles.map(url),
      style
    })})`)
  } catch (error) {
    check() // Gives the reason a file could not be loaded, if there is one.
    throw error
  }
  for (const path of scripts) {
    const bytes = await read(path)
    record(path, bytes)
    let text
    try {
      text = decodeText(bytes).text
    } catch (error) {
      throw new Error(`Could not load ${path} (${error.message})`)
    }
    await evaluate(`${text}\n;undefined`)
  }
  await evaluate('Promise.resolve(window.publishReady).then(() => document.fonts.ready).then(() => undefined)')
  check()

  // Stop the document's scripts first, so that nothing can change between the check and printing.
  await page('Emulation.setScriptExecutionDisabled', { value: true })
  // Check the original CSS, because Chromium discards print features that it does not support.
  await page('DOM.enable')
  await page('CSS.enable')
  const css = []
  for (const styleSheetId of new Set(sheets)) css.push((await page('CSS.getStyleSheetText', { styleSheetId })).text)
  await page('CSS.disable')
  const inline = await evaluate('[...document.querySelectorAll("[style]")].map((element) => element.getAttribute("style"))')
  css.push(...(Array.isArray(inline) ? inline : []))
  refuseAll('The document uses print features that Chromium does not support', findUnsupported(css))

  // Do this after reading the original CSS, because it changes the stylesheets.
  await evaluate(`(${keepScriptStyles})()`)
  refuseAll('The job and document use conflicting page settings',
    await evaluate(`(${applyPageSettings})(${JSON.stringify({ css: pageCss(job.page), ...job.page })})`) ?? [])
  if (marks) {
    await evaluate(`{ const sheet = document.createElement('style'); sheet.id = 'sheetfed-markings'
      sheet.textContent = ${JSON.stringify(markingCss(marks))}; document.head.append(sheet) }`)
  }
  let expected
  const pdf = await addReferences({
    evaluate,
    print: async () => {
      const { data } = await page('Page.printToPDF', {
        printBackground: true,
        preferCSSPageSize: true,
        generateTaggedPDF: true,
        generateDocumentOutline: true
      })
      check()
      return Buffer.from(data, 'base64')
    },
    checkPage: async () => {
      const { problems: lost, text } = await findLostContent(page, evaluate, marks)
      check()
      refuseAll('Some content could be lost or hard to read', lost)
      expected = text
    },
    readKinds: () => readPageKinds(page, evaluate),
    setWidth: async (width) => {
      if (width === null) await page('Emulation.clearDeviceMetricsOverride')
      else await page('Emulation.setDeviceMetricsOverride', { width, height: 1000, deviceScaleFactor: 1, mobile: false })
      await page('Emulation.setEmulatedMedia', { media: width === null ? '' : 'print' })
    },
    changesPageCounter: changesPageCounter(css)
  })
  const printed = readPdf(pdf)
  const missing = await findMissingCharacters(printed, evaluate)
  if (missing) throw new JobError(missing)
  if (!expected) throw new Error('The text to print was not collected.')
  const { problems: lostText, owners } = matchText(expected, printed)
  const hidden = findHiddenText(owners)
  const notes = []
  if (hidden.some((problem) => / is cut off | outside the part /.test(problem))) {
    notes.push('Chromium cuts content that it cannot split where pages break, such as an inline-block, inline-flex or ' +
      'contain: size element taller than a page, and can move content with a negative margin or offset onto the page ' +
      'before a forced break. Let the content split, or remove the offset.')
  }
  if (lostText.some((problem) => / is missing| printed /.test(problem))) {
    notes.push('Chromium can lose or repeat text where pages break, without an error. Different page margins, or ' +
      'removing orphans, widows or break rules near the text, can avoid it.')
  }
  refuseAll('Some text in the finished PDF is missing, repeated, cut off, printed over other text or cannot be checked',
    [...hidden, ...lostText], notes.join('\n'))
  return { pdf, browser: { product, revision }, hashes }
}

// Runs inside the page. Order: document CSS, then supplied stylesheets.
async function prepare({ fonts, styles, style }) {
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
}

// Runs inside the page. Turning scripts off makes Chromium show <noscript> and use CSS for pages without
// scripts. The document's scripts have already run, so keep the styles that apply when scripts are on.
function keepScriptStyles() {
  const update = (media) => {
    if (!/scripting/i.test(media.mediaText)) return
    media.mediaText = media.mediaText.replace(/\(\s*scripting\s*(?::\s*([a-z-]+)\s*)?\)/gi, (_, value) =>
      (!value || value.toLowerCase() === 'enabled' ? '(min-width: 0px)' : '(max-width: -1px)'))
  }
  const updateRules = (rules) => {
    for (const rule of rules) {
      if (rule instanceof CSSMediaRule || rule instanceof CSSImportRule) update(rule.media)
      const inner = rule instanceof CSSImportRule ? rule.styleSheet?.cssRules : rule.cssRules
      if (inner) updateRules(inner)
    }
  }
  const updateRoot = (root) => {
    for (const sheet of [...root.styleSheets, ...root.adoptedStyleSheets]) {
      update(sheet.media)
      updateRules(sheet.cssRules)
    }
    for (const element of root.querySelectorAll('*')) {
      if (element.localName === 'noscript') element.style.setProperty('display', 'none', 'important')
      if (element.shadowRoot) updateRoot(element.shadowRoot)
    }
  }
  updateRoot(document)
}

// Runs inside the page. The job's settings replace the document's general page settings, but not those for
// :first or named pages. Chromium lets a later stylesheet override both, so the job's settings go first and
// the document's general settings are removed.
function applyPageSettings({ css, size, orientation, margins, border, padding, numbers }) {
  const problems = []
  const sides = ['top', 'right', 'bottom', 'left']
  const replaced = [
    ...(size || orientation ? ['size'] : []),
    ...(margins ? ['margin', ...sides.map((side) => `margin-${side}`)] : []),
    ...(padding ? ['padding', ...sides.map((side) => `padding-${side}`)] : []),
    ...(border ? ['border', ...sides.flatMap((side) => ['width', 'style', 'color'].map((part) => `border-${side}-${part}`))] : [])
  ]
  const update = (rules) => {
    for (const rule of rules) {
      if (rule instanceof CSSPageRule) {
        if (numbers && [...rule.cssRules].some(({ name }) => name === 'bottom-right')) {
          problems.push('page.numbers uses @bottom-right, but the document also uses it')
        }
        if (!rule.selectorText.trim()) replaced.forEach((property) => rule.style.removeProperty(property))
      } else if (rule instanceof CSSImportRule) rule.styleSheet && update(rule.styleSheet.cssRules)
      else if (rule.cssRules && !(rule instanceof CSSStyleRule)) update(rule.cssRules)
    }
  }
  for (const sheet of [...document.styleSheets, ...document.adoptedStyleSheets]) update(sheet.cssRules)
  const sheet = document.createElement('style')
  sheet.textContent = css
  document.head.prepend(sheet)
  return [...new Set(problems)]
}

function pageCss({ size, orientation, margins, border, padding, numbers } = {}) {
  const rules = [
    (size || orientation) && `size: ${[size, orientation].filter(Boolean).join(' ')};`,
    margins && `margin: ${margins};`,
    border && `border: ${border};`,
    padding && `padding: ${padding};`,
    numbers && '@bottom-right { content: counter(page) " / " counter(pages); }'
  ]
  return `@page { ${rules.filter(Boolean).join(' ')} }`
}

/**
 * Replaces FOP's document information and XMP dates without changing PDF offsets or stream lengths.
 * @param {Buffer} pdf PDF rendered by FOP.
 * @param {string} date UTC date with whole seconds.
 * @param {string} [conformance] Requested PDF/A profile, whose XMP may include an RDF date sequence.
 * @returns {Buffer} PDF bytes with the requested dates.
 */
function setFopDates(pdf, date, conformance) {
  const digits = date.replace(/\D/g, '')
  const iso = date.replace('Z', '')
  let count = 0
  const changed = pdf.toString('latin1')
    .replace(/(\/CreationDate \(D:)\d{14}([+-]\d\d'\d\d'|Z)\)/g, (_, key, zone) => {
      count += 1
      return `${key}${digits}${zone === 'Z' ? 'Z' : "+00'00'"})`
    })
    .replace(/(<xmp:(?:Create|Metadata|Modify)Date>|<dc:date>)\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d([+-]\d\d:\d\d|Z)</g, (_, key, zone) => {
      count += 1
      return `${key}${iso}${zone === 'Z' ? 'Z' : '+00:00'}<`
    })
    /** FOP wraps the Dublin Core date in an RDF sequence when a PDF/A profile is enabled. */
    .replace(/(<dc:date>\s*<rdf:Seq>\s*<rdf:li>)\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d([+-]\d\d:\d\d|Z)(<\/rdf:li>\s*<\/rdf:Seq>\s*<\/dc:date>)/g, (_, before, zone, after) => {
      count += 1
      return `${before}${iso}${zone === 'Z' ? 'Z' : '+00:00'}${after}`
    })
  /** FOP adds a Dublin Core date only when the document supplies one. */
  if (conformance ? count !== 3 && count !== 4 : count !== 4) {
    throw new Error(`Expected ${conformance ? '3 or 4' : '4'} PDF dates from FOP but found ${count}.`)
  }
  return Buffer.from(changed, 'latin1')
}

// FOP writes a random file identifier. Sheetfed replaces it with one made from the rest of the file, at the same
// length, so that the same job with a date gives the same bytes.
function setFopFileId(pdf) {
  const pattern = /(\/ID \[<)[0-9A-F]{32}(> <)[0-9A-F]{32}(>\])/g
  const text = pdf.toString('latin1')
  const found = text.match(pattern)?.length ?? 0
  if (found !== 1) throw new Error(`Expected 1 file identifier from FOP but found ${found}.`)
  const id = createHash('sha256').update(text.replace(pattern, '$1$2$3'), 'latin1').digest('hex').slice(0, 32).toUpperCase()
  return Buffer.from(text.replace(pattern, `$1${id}$2${id}$3`), 'latin1')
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
