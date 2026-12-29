import { readPdf } from './pdf.js'

/**
 * Describes how a PDF was made. For DocBook, tools lists the versions of FOP, Saxon, DocBook XSL and Java.
 * "full" records file names, hashes and page, marking and watermark settings. "minimal" records only
 * versions and file hashes. Recorded names come from the job or Sheetfed's staged assets.
 */
export function describe(job, { version, browser, tools, hashes, stylesheets = [], images = [] }) {
  const minimal = job.metadata === 'minimal'
  const file = (path) => (minimal ? '' : `${path} `) + `sha256:${hashes.get(path)}`
  const details = { sheetfed: version, ...(tools ? { tools } : { browser }), document: file(job.document) }
  if (!tools && job.styles?.length) details.styles = job.styles.map(file)
  if (job.scripts?.length) details.scripts = job.scripts.map(file)
  if (tools && job.fonts?.length) details.fonts = job.fonts.map(({ source }) => file(source))
  if (images.length) details.images = images.map(file)
  // A DocBook job's styles are data, and the caller's stylesheets are not files of the job.
  if (tools && stylesheets.length) details.stylesheets = stylesheets.map(({ name, hash }) => `${minimal ? '' : `${name} `}sha256:${hash}`)
  if (!minimal) {
    if (tools && job.styles) details.styles = job.styles
    if (job.page) details.page = job.page
    if (job.markings) details.markings = job.markings
    if (job.watermark) details.watermark = job.watermark
    if (job.target?.conformance) details.conformance = job.target.conformance
    if (job.allowQuirksMode) details.allowQuirksMode = true
  }
  return details
}

/**
 * Adds Producer and Sheetfed entries to the PDF's document information. They are appended as a standard PDF
 * update, so Chromium's bytes stay unchanged and the original is still in the file.
 */
export function addMetadata(pdf, { producer, details }) {
  const fail = (what) => { throw new Error(`Cannot add metadata to the PDF made by this browser: ${what}.`) }
  const { index: { start, trailer, size }, readDictionary } = readPdf(pdf)
  const root = /\/Root\s+(\d+ \d+ R)/.exec(trailer)?.[1] ?? fail('it has no root')
  const info = /\/Info\s+(\d+) 0 R/.exec(trailer)?.[1]
  const id = /\/ID\s*(\[[^\]]*\])/.exec(trailer)?.[1]
  const kept = (info ? readEntries(readDictionary(Number(info)), fail) : []).filter(([name]) => name !== 'Sheetfed' && (name !== 'Producer' || producer === undefined))
  const entries = [...kept, ...(producer === undefined ? [] : [['Producer', pdfString(producer)]]), ['Sheetfed', pdfString(JSON.stringify(details))]]

  let text = pdf.toString('latin1')
  if (!text.endsWith('\n')) text += '\n'
  const objectAt = text.length
  text += `${size} 0 obj\n<<${entries.map(([name, value]) => `/${name} ${value}`).join('\n')}>>\nendobj\n`
  const indexAt = text.length
  text += `xref\n${size} 1\n${String(objectAt).padStart(10, '0')} 00000 n \ntrailer\n`
    + `<</Size ${size + 1}\n/Root ${root}\n/Info ${size} 0 R${id ? `\n/ID ${id}` : ''}\n/Prev ${start}>>\nstartxref\n${indexAt}\n%%EOF\n`
  return Buffer.from(text, 'latin1')
}

// Splits a dictionary of names and strings into [name, value as written]. Anything else is refused.
function readEntries(dictionary, fail) {
  const body = /^\s*<<([^]*)>>\s*$/.exec(dictionary)?.[1] ?? fail('its document information is not a dictionary')
  const entries = []
  let at = 0
  const skip = () => { while (/\s/.test(body[at] ?? '')) at += 1 }
  for (skip(); at < body.length; skip()) {
    const name = /\/([^\s/[\]<>()]+)\s*/y
    name.lastIndex = at
    const found = name.exec(body) ?? fail('its document information has an unexpected entry')
    at = name.lastIndex
    const from = at
    if (body[at] === '<') {
      at = body.indexOf('>', at) + 1 || fail('a hex string is not closed')
    } else if (body[at] === '(') {
      // Literal strings can contain balanced brackets, and escaped characters.
      for (let depth = 0; ; at += 1) {
        if (at >= body.length) fail('a string is not closed')
        if (body[at] === '\\') at += 1
        else if (body[at] === '(') depth += 1
        else if (body[at] === ')' && --depth === 0) { at += 1; break }
      }
    } else fail(`its document information has an unexpected value for /${found[1]}`)
    entries.push([found[1], body.slice(from, at)])
  }
  return entries
}

// Plain ASCII is written as it is. Anything else is written as UTF-16, as PDF requires.
function pdfString(text) {
  if (/^[\x20-\x7e]*$/.test(text)) return `(${text.replace(/[\\()]/g, '\\$&')})`
  const units = Array.from({ length: text.length }, (_, at) => text.charCodeAt(at).toString(16).padStart(4, '0'))
  return `<FEFF${units.join('').toUpperCase()}>`
}
