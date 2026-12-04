import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { BASE_XSL } from './docbook/base.js'
import { findBrokenReferences, readExpectedText, readLaidOutPages, readXml } from './fo.js'
import { JobError, refuseAll } from './job.js'
import { readPdf } from './pdf.js'
import { matchText } from './text.js'
import { findHiddenText } from './visible.js'

const DOCBOOK = 'http://docbook.org/ns/docbook'
const XINCLUDE = 'http://www.w3.org/2001/XInclude'
// The parts of a document that DocBook XSL starts on a new page sequence, when they are the document itself or
// are directly inside a set, book or part. Only these can have their own marking.
const COMPONENTS = new Set(['set', 'book', 'part', 'reference', 'chapter', 'appendix', 'preface', 'article', 'glossary',
  'bibliography', 'index', 'setindex', 'colophon', 'dedication', 'acknowledgements'])
const CONTAINERS = new Set(['set', 'book', 'part'])
// Page sizes that CSS names, in points.
const SIZES = {
  a5: [419.53, 595.28], a4: [595.28, 841.89], a3: [841.89, 1190.55], b5: [498.9, 708.66], b4: [708.66, 1000.63],
  'jis-b5': [515.91, 728.5], 'jis-b4': [728.5, 1031.81], letter: [612, 792], legal: [612, 1008], ledger: [792, 1224]
}
const UNITS = { pt: 1, pc: 12, in: 72, cm: 72 / 2.54, mm: 72 / 25.4, px: 0.75 }
// The marking style properties that XSL-FO has with the same meaning.
const MARKING_STYLE = new Set(['color', 'font-family', 'font-size', 'font-weight', 'font-style'])
// Generic families are printed with fonts that FOP does not embed, so they use Sheetfed's default fonts.
const GENERIC = { serif: 'Liberation Serif', 'sans-serif': 'Liberation Sans', monospace: 'Liberation Mono' }

/**
 * Publishes a DocBook 5 document with Apache FOP and returns { pdf, tools, hashes }. The document is checked against
 * the DocBook schema, turned into XSL-FO by the DocBook XSL stylesheets with Sheetfed's layout, and laid out once by
 * FOP. The PDF is then checked against what FOP was asked to print.
 *
 * tools   From fop() in fop.js, or the same functions supplied another way.
 * read    Reads a file the job names.
 * marks   The markings, from the marking function: { page name: { box: style } }, or null.
 */
export async function publishDocBook(job, { tools, read, marks, signal }) {
  refuseHtmlSettings(job)
  const hashes = new Map()
  const load = async (path) => {
    const bytes = await read(path)
    hashes.set(path, createHash('sha256').update(bytes).digest('hex'))
    return bytes
  }
  const source = decodeUtf8(job.document, await load(job.document))
  const document = prepareDocument(source, marks)
  const page = pageGeometry(job.page)
  const versions = await tools.versions(signal)

  const folder = await mkdtemp(join(tmpdir(), 'sheetfed-docbook-'))
  try {
    const file = (name) => join(folder, name)
    await writeFile(file('document.xml'), document.text)
    const invalid = await tools.validate(file('document.xml'), signal)
    refuseAll(`${job.document} is not valid DocBook 5`, invalid.map((line) => line.replace(/^.*?document\.xml:/, 'line ')))

    await writeFile(file('base.xsl'), BASE_XSL)
    const styles = []
    for (const [index, path] of (job.styles ?? []).entries()) {
      await writeFile(file(`style-${index}.xsl`), await load(path))
      styles.push(`style-${index}.xsl`)
    }
    await writeFile(file('main.xsl'), mainStylesheet({ stylesheet: tools.stylesheet, styles, page, marks, endId: document.endId, numbers: job.page?.numbers === true }))
    const transformed = await refuseFailure('The DocBook stylesheets', stylesheetProblems,
      () => tools.transform(file('main.xsl'), file('document.xml'), file('document.fo'), signal))
    refuseAll('The DocBook stylesheets reported problems', stylesheetProblems(transformed))

    // The page count in "N / M" is the last page of an empty block at the end of the document.
    let fo = fixSpaces(await readFile(file('document.fo'), 'utf8'))
    const end = fo.lastIndexOf('</fo:flow>')
    if (end < 0) throw new Error('The DocBook stylesheets made no pages.')
    fo = `${fo.slice(0, end)}<fo:block id="${document.endId}"/>${fo.slice(end)}`
    refuseAll('Some page numbers or links refer to an id that is not in the document', findBrokenReferences(fo))
    await writeFile(file('document.fo'), fo)

    const fonts = []
    for (const [index, font] of (job.fonts ?? []).entries()) {
      const name = `font-${index}${/\.\w+$/.exec(font.source)?.[0] ?? ''}`
      await writeFile(file(name), await load(font.source))
      fonts.push({ ...font, url: pathToFileURL(file(name)).href })
    }
    await writeFile(file('fop.xconf'), fopConfig(fonts))
    const laidOut = await refuseFailure('Apache FOP', fopProblems, () => tools.layout(file('document.fo'), file('fop.xconf'), file('document.if'), signal))
    const rendered = await refuseFailure('Apache FOP', fopProblems, () => tools.render(file('document.if'), file('fop.xconf'), file('document.pdf'), signal))
    refuseAll('Apache FOP reported problems', [...fopProblems(laidOut), ...fopProblems(rendered)])

    const pdf = await readFile(file('document.pdf'))
    const pages = readLaidOutPages(await readFile(file('document.if'), 'utf8'))
    checkPdf(pdf, { expected: readExpectedText(fo), pages, document, marks, page, numbers: job.page?.numbers === true })
    return { pdf, tools: versions, hashes }
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
}

// A tool that ran but failed, such as with an error in a style, refuses the job with its messages.
async function refuseFailure(tool, problems, run) {
  try {
    return await run()
  } catch (error) {
    if (typeof error?.output !== 'string') throw error
    const found = problems(error.output)
    refuseAll(`${tool} failed`, found.length ? found : [error.message])
    throw error
  }
}

// Settings that only an HTML document can use.
function refuseHtmlSettings(job) {
  const used = ['scripts', 'style', 'allowQuirksMode'].filter((name) => job[name] !== undefined && !(Array.isArray(job[name]) && !job[name].length))
  for (const name of ['border', 'padding']) if (job.page?.[name] !== undefined) used.push(`page.${name}`)
  if (used.length) throw new JobError(`${used.join(', ')} can only be used with an HTML document. For DocBook, use styles: XSL stylesheets for the DocBook XSL stylesheets.`)
}

function decodeUtf8(path, bytes) {
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    const declared = /^\s*<\?xml\b[^>]*?\bencoding\s*=\s*["']([^"']+)["']/.exec(text)?.[1]
    if (declared && !/^utf-?8$/i.test(declared)) throw new Error()
    return text
  } catch {
    throw new JobError(`${path} must be UTF-8.`)
  }
}

/**
 * Checks the document's markings and what it refers to, and gives each part that can have its own marking an id, so
 * that its pages can be found. Returns { text, markingOf: Map from each id to the page name of its marking ('' for
 * the usual one), endId: an id that the document does not use, for the end of the document }.
 */
function prepareDocument(source, marks) {
  const problems = []
  const insertions = []
  const markingOf = new Map()
  const used = new Set()
  const stack = []
  let count = 0
  let root = true
  // The ids that Sheetfed adds must not be ones that the document already has.
  const ids = new Set()
  const unused = (name) => {
    let id = name()
    while (ids.has(id)) id = name()
    ids.add(id)
    return id
  }
  try {
    readXml(source, { open(_, attributes) { if (attributes['xml:id'] !== undefined) ids.add(attributes['xml:id']) } })
    readXml(source, {
      open(name, attributes, at) {
        const namespaces = { ...(stack.at(-1)?.namespaces ?? {}) }
        for (const [key, value] of Object.entries(attributes)) {
          if (key === 'xmlns') namespaces[''] = value
          else if (key.startsWith('xmlns:')) namespaces[key.slice(6)] = value
        }
        const [prefix, local] = name.includes(':') ? name.split(':') : ['', name]
        const namespace = namespaces[prefix]
        const parent = stack.at(-1)
        if (root && (namespace !== DOCBOOK || !COMPONENTS.has(local))) {
          throw new JobError('The document must be DocBook 5: its first element must be a book, article or another part of a document, in the namespace http://docbook.org/ns/docbook.')
        }
        if (namespace === XINCLUDE) problems.push(`<${name}> includes another file, which is not supported yet. Include it before publishing.`)
        if (['imagedata', 'videodata', 'audiodata', 'textdata'].includes(local) && (attributes.fileref || attributes.entityref)) {
          problems.push(`<${name}> refers to ${attributes.fileref ?? attributes.entityref}. Files that the document refers to are not supported yet.`)
        }
        const isComponent = namespace === DOCBOOK && COMPONENTS.has(local) && (root || (parent.isContainer && parent.isComponent))
        let marking = parent?.marking ?? ''
        if (attributes.security !== undefined) {
          // A marking on anything else must be the same as its part's, because it cannot start a new page.
          if (!isComponent) {
            if (attributes.security !== marking) {
              problems.push(`<${name}${xmlIdOf(attributes)}> is marked "${attributes.security}" inside a part marked "${marking || 'the usual marking'}". Only the document and the parts directly inside a set, book or part start new pages, so only they can have a different marking.`)
            }
          } else if (!marks?.[attributes.security] || attributes.security === '') {
            problems.push(`<${name}> uses the marking "${attributes.security}", which the job's markings.pages does not have.`)
          } else {
            marking = attributes.security
            used.add(marking)
          }
        }
        const xmlId = attributes['xml:id']
        if (xmlId !== undefined) markingOf.set(xmlId, marking)
        else if (isComponent) {
          // xml:id is in the XML namespace, so it needs no declaration.
          const id = unused(() => `sheetfed-part-${++count}`)
          insertions.push([at, ` xml:id="${id}"`])
          markingOf.set(id, marking)
        }
        stack.push({ namespaces, marking, isComponent, isContainer: namespace === DOCBOOK && CONTAINERS.has(local) })
        root = false
      },
      close() { stack.pop() }
    })
  } catch (error) {
    if (error instanceof JobError) throw error
    throw new JobError(`The document cannot be read as DocBook: ${error.message}`, { cause: error })
  }
  for (const name of Object.keys(marks ?? {})) {
    if (name && !used.has(name)) problems.push(`markings.pages.${name} is not used: no part of the document has security="${name}".`)
  }
  refuseAll('The document cannot be published', problems)
  let text = source
  for (const [at, attribute] of insertions.reverse()) text = text.slice(0, at) + attribute + text.slice(at)
  let ends = 0
  return { text, markingOf, endId: unused(() => `sheetfed-end${ends++ ? `-${ends}` : ''}`) }
}

const xmlIdOf = (attributes) => (attributes['xml:id'] ? ` xml:id="${attributes['xml:id']}"` : '')

// The page size and margins in points: { width, height, top, right, bottom, left }.
function pageGeometry({ size, orientation, margins } = {}) {
  const length = (value) => {
    const found = /^(-?\d*\.?\d+)(pt|pc|in|cm|mm|px)$/i.exec(value)
    if (!found || Number(found[1]) < 0) throw new JobError(`page: "${value}" is not a length that DocBook jobs support. Use pt, pc, in, cm, mm or px.`)
    return Number(found[1]) * UNITS[found[2].toLowerCase()]
  }
  let [width, height] = SIZES.letter
  let landscape = orientation === 'landscape'
  if (size) {
    const words = size.trim().split(/\s+/)
    const turned = words.at(-1).toLowerCase()
    if (turned === 'landscape' || turned === 'portrait') {
      words.pop()
      landscape ||= turned === 'landscape'
    }
    if (words.length === 1 && SIZES[words[0].toLowerCase()]) [width, height] = SIZES[words[0].toLowerCase()]
    else if (words.length === 1 || words.length === 2) [width, height] = [length(words[0]), length(words.at(-1))]
    else throw new JobError(`page.size "${size}" is not a size that DocBook jobs support.`)
  }
  if (landscape && width < height) [width, height] = [height, width]
  // Chromium's default margins, so that a job without margins looks alike with either kind of document.
  const values = (margins ?? '0.4in').trim().split(/\s+/).map(length)
  if (values.length > 4) throw new JobError('page.margins has more than 4 values.')
  const [top, right = top, bottom = top, left = right] = values
  return { width, height, top, right, bottom, left }
}

// Reads the text of a marking box, written by the marking function as CSS strings.
function markingLines(box) {
  const strings = [...box.content.matchAll(/"((?:\\[0-9A-Fa-f]{1,6} ?|\\[^0-9A-Fa-f]|[^"\\])*)"/g)].map(([, inside]) =>
    inside.replace(/\\([0-9A-Fa-f]{1,6}) ?|\\([^0-9A-Fa-f])/g, (_, hex, other) => (hex ? String.fromCodePoint(parseInt(hex, 16)) : other)))
  return strings.join('').split('\n').filter((line) => line.trim())
}

const escape = (text) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

function markingBlocks(boxes) {
  for (const box of Object.keys(boxes)) {
    if (box !== 'top-center' && box !== 'bottom-center') throw new JobError(`The markings use the ${box} box. DocBook jobs can only use top-center and bottom-center.`)
  }
  const box = boxes['top-center'] ?? boxes['bottom-center']
  const attributes = Object.entries(box).filter(([name]) => !['content', 'text-align', 'white-space'].includes(name)).map(([name, value]) => {
    if (!MARKING_STYLE.has(name)) throw new JobError(`The marking style uses ${name}, which DocBook jobs do not support. Use ${[...MARKING_STYLE].join(', ')}.`)
    const family = name === 'font-family' ? value.split(',').map((item) => GENERIC[item.trim().replace(/^["']|["']$/g, '')] ?? item.trim()).join(', ') : value
    return ` ${name}="${escape(family)}"`
  }).join('')
  return markingLines(box).map((line) => `<fo:block text-align="center"${attributes}>${escape(line)}</fo:block>`).join('')
}

// The stylesheet Sheetfed gives Saxon. Its own templates and parameters take precedence over every imported one, so
// the job's styles cannot change the page, markings or page numbers.
function mainStylesheet({ stylesheet, styles, page, marks, endId, numbers }) {
  const pt = (value) => `${Math.round(value * 1000) / 1000}pt`
  const params = {
    'page.width': pt(page.width), 'page.height': pt(page.height), 'double.sided': '0',
    'page.margin.top': '0pt', 'region.before.extent': pt(page.top), 'body.margin.top': pt(page.top),
    'page.margin.bottom': '0pt', 'region.after.extent': pt(page.bottom), 'body.margin.bottom': pt(page.bottom),
    'page.margin.inner': pt(page.left), 'page.margin.outer': pt(page.right), 'header.rule': '0', 'footer.rule': '0'
  }
  const named = Object.entries(marks ?? {}).filter(([name]) => name)
  let choose = ''
  if (marks && !named.length) choose = markingBlocks(marks[''])
  else if (marks) {
    choose = `<xsl:variable name="name" select="string(ancestor-or-self::*[@security][1]/@security)"/><xsl:choose>${
      named.map(([name, boxes]) => `<xsl:when test="$name = '${name}'">${markingBlocks(boxes)}</xsl:when>`).join('')
    }<xsl:otherwise>${markingBlocks(marks[''])}</xsl:otherwise></xsl:choose>`
  }
  const band = (height, content) => `<fo:block-container height="${pt(height)}" display-align="center">${content || '<fo:block/>'}</fo:block-container>`
  const number = numbers ? `<fo:block text-align="right" font-family="Liberation Sans" font-size="9pt"><fo:page-number/> / <fo:page-number-citation-last ref-id="${endId}"/></fo:block>` : '<fo:block/>'
  const footer = `<fo:table table-layout="fixed" width="100%"><fo:table-column column-width="proportional-column-width(1)"/><fo:table-column column-width="proportional-column-width(4)"/><fo:table-column column-width="proportional-column-width(1)"/><fo:table-body><fo:table-row><fo:table-cell><fo:block/></fo:table-cell><fo:table-cell><xsl:call-template name="sheetfed.marking"/><fo:block/></fo:table-cell><fo:table-cell>${number}</fo:table-cell></fo:table-row></fo:table-body></fo:table>`
  return `<?xml version="1.0" encoding="UTF-8"?>
<xsl:stylesheet version="1.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform" xmlns:fo="http://www.w3.org/1999/XSL/Format">
  <xsl:import href="${escape(pathToFileURL(stylesheet).href)}"/>
  <xsl:import href="base.xsl"/>
${styles.map((name) => `  <xsl:import href="${name}"/>`).join('\n')}
${Object.entries(params).map(([name, value]) => `  <xsl:param name="${name}">${value}</xsl:param>`).join('\n')}
  <xsl:template name="sheetfed.marking">${choose}</xsl:template>
  <xsl:template name="header.table">${band(page.top, marks ? '<xsl:call-template name="sheetfed.marking"/>' : '')}</xsl:template>
  <xsl:template name="footer.table">${band(page.bottom, marks || numbers ? footer : '')}</xsl:template>
  <!-- Pages are numbered from 1 at the first page to the last, so that every page number is the page in the PDF. -->
  <xsl:template name="page.number.format">1</xsl:template>
  <xsl:template name="initial.page.number">auto</xsl:template>
</xsl:stylesheet>
`
}

function fopConfig(fonts) {
  const weight = (value = 'normal') => ({ normal: 'normal', bold: 'bold' }[value] ?? value)
  const embedded = fonts.map(({ url, family, weight: fontWeight, style = 'normal' }) =>
    `<font embed-url="${escape(url)}" kerning="yes"><font-triplet name="${escape(family)}" style="${escape(style)}" weight="${escape(weight(fontWeight))}"/></font>`).join('')
  const substitutions = Object.entries(GENERIC).map(([from, to]) =>
    `<substitution><from font-family="${from}"/><to font-family="${to}"/></substitution>`).join('')
  return `<?xml version="1.0" encoding="UTF-8"?>
<fop version="1.0">
  <accessibility>true</accessibility>
  <renderers>
    <renderer mime="application/pdf">
      <version>1.4</version>
      <fonts>${embedded}<auto-detect/><substitutions>${substitutions}</substitutions></fonts>
    </renderer>
  </renderers>
</fop>
`
}

/**
 * Fixes each space before and after a block at its optimum. FOP 2.10 can break pages as if spaces were at their
 * minimum and then print them at their optimum, which puts the last lines of a page below the area for the text,
 * into the margin, without a warning. DocBook XSL gives paragraphs, lists and headings spaces that can shrink.
 */
export function fixSpaces(fo) {
  return fo.replace(/<fo:[^>]*\bspace-(?:before|after)\.optimum="[^"]*"[^>]*>/g, (tag) => {
    for (const side of ['before', 'after']) {
      const optimum = new RegExp(`\\bspace-${side}\\.optimum="([^"]*)"`).exec(tag)?.[1]
      if (optimum !== undefined) tag = tag.replace(new RegExp(`\\bspace-${side}\\.(minimum|maximum)="[^"]*"`, 'g'), `space-${side}.$1="${optimum}"`)
    }
    return tag
  })
}

// Saxon warns about the DocBook XSL stylesheets themselves, and DocBook XSL says which paper it uses. Everything
// else, such as a link to an id that does not exist, is a problem.
function stylesheetProblems(output) {
  const problems = []
  let warning = false
  for (const line of output.split('\n')) {
    if (/^Warning at /.test(line)) { warning = true; continue }
    if (warning && /^\s/.test(line)) continue
    warning = false
    if (!line.trim() || /^Making (portrait|landscape) pages on /.test(line)) continue
    problems.push(line.trim())
  }
  return [...new Set(problems)]
}

// FOP writes each message after a line saying where it came from. Information is not a problem.
function fopProblems(output) {
  return [...new Set(output.split('\n').flatMap((line) => {
    const found = /^(?:SEVERE|WARNING|WARN|ERROR|FATAL)\b:?\s*(.*)$/.exec(line.trim()) ?? /\[(?:WARN|ERROR|FATAL)\]\s*(.*)$/.exec(line)
    return found ? [found[1]] : []
  }))]
}

const normalize = (text) => text.normalize('NFKC').toLowerCase().replace(/[\p{White_Space}\p{Cc}\p{Cf}]/gu, '')

function checkPdf(pdf, { expected, pages, document, marks, page, numbers }) {
  const printed = readPdf(pdf)
  if (printed.pages.length !== pages.length) throw new Error(`FOP laid out ${pages.length} pages but the PDF has ${printed.pages.length}.`)

  // A style can bring its own page masters, so every page must be the size that the job asks for.
  const size = ({ width, height }) => `${(width / UNITS.mm).toFixed(1)} × ${(height / UNITS.mm).toFixed(1)} mm`
  refuseAll(`Every page must be ${size(page)}, the size that the job asks for`, printed.pages.flatMap((printedPage, index) =>
    Math.abs(printedPage.width - page.width) > 0.05 || Math.abs(printedPage.height - page.height) > 0.05 ? [`page ${index + 1} is ${size(printedPage)}`] : []))

  // Every font must be in the PDF, or the text can look different, or be unreadable, on another computer.
  const fonts = new Map()
  printed.pages.forEach((_, index) => {
    for (const { font } of printed.readItems(index)) {
      if (font !== undefined && !fonts.has(font)) fonts.set(font, index)
    }
  })
  const notEmbedded = []
  for (const [font, index] of fonts) {
    const own = printed.readDictionary(font)
    const name = /\/BaseFont\s*\/([^\s/[\]<>()]+)/.exec(own)?.[1] ?? 'unknown'
    if (/\/Subtype\s*\/Type3/.test(own)) continue
    const descendant = /\/DescendantFonts\s*\[\s*(\d+) 0 R/.exec(own)?.[1]
    const described = descendant ? printed.readDictionary(Number(descendant)) : own
    const descriptor = /\/FontDescriptor\s+(\d+) 0 R/.exec(described)?.[1]
    if (!descriptor || !/\/FontFile[23]?\s/.test(printed.readDictionary(Number(descriptor)))) {
      notEmbedded.push(`${name.replace(/^[A-Z]{6}\+/, '')}, first used on page ${index + 1}`)
    }
  }
  refuseAll('Some text uses a font that is not in the PDF. Name a font that is installed or supplied in the job, instead of a generic family or a font FOP has built in', notEmbedded)

  const { problems: lostText, owners } = matchText(expected, printed)
  refuseAll('Some text in the finished PDF is missing, repeated, cut off, printed over other text or cannot be checked',
    [...findHiddenText(owners), ...lostText])

  // Each page must show the marking of the part of the document on it, at the top and bottom, and its page number.
  const problems = []
  const lines = Object.fromEntries(Object.entries(marks ?? {}).map(([name, boxes]) => [name, markingLines(boxes['top-center'] ?? boxes['bottom-center'])]))
  let current = document.markingOf.values().next().value ?? ''
  pages.forEach(({ ids }, index) => {
    const names = new Set(ids.filter((id) => document.markingOf.has(id)).map((id) => document.markingOf.get(id)))
    if (names.size > 1) problems.push(`page ${index + 1} has parts of the document with different markings: ${[...names].map((name) => name || 'the usual marking').join(', ')}`)
    if (names.size === 1) current = [...names][0]
    // readText lists the same text, in the same order, as the text in readItems.
    const { height } = printed.pages[index]
    const texts = printed.readText(index)
    const top = []
    const bottom = []
    // Each line is in the margin or the body by the middle of its letters, because the last line of the body can
    // reach a little past its edge.
    printed.readItems(index).filter(({ kind }) => kind === 'text').forEach(({ matrix, size }, at) => {
      const middle = matrix[5] + 0.25 * size * Math.hypot(matrix[2], matrix[3])
      if (middle > height - page.top) top.push(texts[at].text)
      else if (middle < page.bottom) bottom.push(texts[at].text)
    })
    const marking = marks ? (lines[current] ?? lines['']).join(' ') : ''
    const number = numbers ? `${index + 1} / ${pages.length}` : ''
    const shown = (list) => list.join('').replace(/\s+/g, ' ').trim()
    if (normalize(top.join('')) !== normalize(marking)) {
      problems.push(`page ${index + 1} shows "${shown(top)}" at the top, but should show only "${marking}"`)
    }
    const below = normalize(bottom.join(''))
    if (below !== normalize(marking + number) && below !== normalize(number + marking)) {
      problems.push(`page ${index + 1} shows "${shown(bottom)}" at the bottom, but should show only "${[marking, number].filter(Boolean).join('" and "')}"`)
    }
  })
  refuseAll('Some pages do not show the right marking or page number', problems)
}
