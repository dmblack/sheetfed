import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { baseStylesheet } from './docbook/base.js'
import { postScriptName } from './docbook/fonts.js'
import { checkImage, IMAGE_PATH, imageType } from './docbook/images.js'
import { checkFoResources } from './docbook/resources.js'
import { checkNames, INLINE, NAMES_XSL, readNames, readStyles, roleTemplates, stylesXsl } from './docbook/styles.js'
import { readWatermark, watermarkImageName } from './docbook/watermark.js'
import { addTurnedPageMasters, decode, findBrokenReferences, readExpectedText, readLaidOutPages, readXml, removeLostDestinations, retargetReferences } from './fo.js'
import { fontWeight } from './fop.js'
import { JobError, refuseAll } from './job.js'
import { readRegions } from './layout.js'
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
// Generic families are printed with fonts that FOP does not embed, so they are printed with Sheetfed's default fonts.
const GENERIC = { serif: 'Liberation Serif', 'sans-serif': 'Liberation Sans', monospace: 'Liberation Mono' }

/**
 * Publishes a DocBook 5 document with Apache FOP and returns { pdf, tools, hashes }, and layout if asked for (see
 * publishWithLayout in publish.js). The document is checked against
 * the DocBook schema, turned into XSL-FO by the DocBook XSL stylesheets with Sheetfed's layout, and laid out once by
 * FOP. The PDF is then checked against what FOP was asked to print.
 *
 * tools   From fop() in fop.js, or the same functions supplied another way.
 * read    Reads a file the job names.
 * marks        The markings, from the marking function: { page name: { box: style } }, or null.
 * layout       Whether to find where each part of the document with an id is printed.
 * stylesheets  XSL stylesheets from the caller, as trusted code: [Uint8Array]. They are imported after the job's
 *              styles.
 */
export async function publishDocBook(job, { tools, read, marks, signal, layout = false, stylesheets = [] }) {
  refuseHtmlSettings(job)
  refuseFontNames(job.fonts)
  const styles = readStyles(job.styles)
  const hashes = new Map()
  const load = async (path) => {
    const bytes = await read(path)
    hashes.set(path, createHash('sha256').update(bytes).digest('hex'))
    return bytes
  }
  const source = decodeUtf8(job.document, await load(job.document))
  const document = prepareDocument(source, marks)
  const watermarkLabel = job.watermark ?? 'DRAFT'
  const watermarkImage = watermarkImageName(watermarkLabel, document.images)
  const page = pageGeometry(job.page)
  const turned = turnedParts(job.page?.parts, page, document)
  const versions = await tools.versions(signal)

  const folder = await mkdtemp(join(tmpdir(), 'sheetfed-docbook-'))
  try {
    const file = (name) => join(folder, name)
    /** The document and its images have their own resource base, away from Sheetfed's generated files. */
    const imageBase = `${pathToFileURL(file('document')).href}/`
    await mkdir(file('document'))
    const source = file('document/document.xml')
    await writeFile(source, document.text)
    const unusable = []
    const imageBytes = new Map()
    for (const path of document.images) {
      const bytes = await load(path)
      imageBytes.set(path, bytes)
      unusable.push(...checkImage(path, bytes))
      await mkdir(dirname(file(`document/${path}`)), { recursive: true })
      await writeFile(file(`document/${path}`), bytes)
    }
    refuseAll('Some images cannot be used', unusable)
    const invalid = await tools.validate(source, signal)
    refuseAll(`${job.document} is not valid DocBook 5`, invalid.map((line) => line.replace(/^.*?document\.xml:/, 'line ')))

    const numbers = job.page?.numbers === true
    if (Object.keys(styles.parameters).length || Object.keys(styles.attributeSets).length) {
      await writeFile(file('names.xsl'), NAMES_XSL)
      const listed = await refuseFailure('Listing the names in the DocBook XSL stylesheets', stylesheetProblems,
        () => tools.transform(file('names.xsl'), tools.stylesheet, file('names.txt'), signal))
      refuseAll('Listing the names in the DocBook XSL stylesheets reported problems', stylesheetProblems(listed))
      refuseAll('The job\'s styles cannot be used', checkNames(styles, readNames(await readFile(file('names.txt'), 'utf8')), new Set(Object.keys(pageParameters(page)))))
    }
    await writeFile(file('base.xsl'), baseStylesheet(watermarkImage))
    await writeFile(file('styles.xsl'), stylesXsl(styles))
    const imports = ['base.xsl', 'styles.xsl']
    for (const [index, bytes] of stylesheets.entries()) {
      await writeFile(file(`stylesheet-${index}.xsl`), bytes)
      imports.push(`stylesheet-${index}.xsl`)
    }
    await writeFile(file('main.xsl'), mainStylesheet({
      stylesheet: tools.stylesheet, imports, roles: styles.roles, page, marks, endId: document.endId, numbers, turned,
      watermark: job.watermark ? watermarkImage : undefined
    }))
    const transformed = await refuseFailure('The DocBook stylesheets', stylesheetProblems,
      () => tools.transform(file('main.xsl'), source, file('document.fo'), signal))
    refuseAll('The DocBook stylesheets reported problems', stylesheetProblems(transformed))

    // The page count in "N / M" is the last page of an empty block at the end of the document.
    let fo = retargetReferences(removeLostDestinations(fixSpaces(await readFile(file('document.fo'), 'utf8'))), document.parents)
    /** DocBook XSL emits a plain Dublin Core title, but PDF/A requires a language alternative. */
    if (job.target.conformance) {
      fo = fo.replace(/<dc:title>([^<]*)<\/dc:title>/g, '<dc:title><rdf:Alt><rdf:li xml:lang="x-default">$1</rdf:li></rdf:Alt></dc:title>')
    }
    if (turned.length) fo = addTurnedPageMasters(fo, TURNED)
    const end = fo.lastIndexOf('</fo:flow>')
    if (end < 0) throw new Error('The DocBook stylesheets made no pages.')
    fo = `${fo.slice(0, end)}<fo:block id="${document.endId}"/>${fo.slice(end)}`
    refuseAll('Some page numbers or links refer to an id that is not in the document', findBrokenReferences(fo))
    fo = replaceGenericFamilies(fo)
    /** Check generated resources before FOP runs and stage the managed asset only if a master refers to it. */
    const watermarkMasters = checkFoResources(fo, document.images, imageBase, watermarkImage)
    if (watermarkMasters.size) {
      const bytes = await readWatermark(watermarkLabel, tools.stylesheet)
      await writeFile(file(`document/${watermarkImage}`), bytes)
      imageBytes.set(watermarkImage, bytes)
      hashes.set(watermarkImage, createHash('sha256').update(bytes).digest('hex'))
    }
    await writeFile(file('document.fo'), fo)

    // FOP is given the job's fonts and the tools' fonts, and no others, so that every font in the PDF is one that
    // the caller chose. A job's font replaces a tools' font with the same family, weight and style.
    const fonts = []
    for (const [index, font] of (job.fonts ?? []).entries()) {
      const name = `font-${index}${/\.\w+$/.exec(font.source)?.[0] ?? ''}`
      await writeFile(file(name), await load(font.source))
      fonts.push({ family: font.family, weight: fontWeight(font.weight), style: font.style ?? 'normal', url: pathToFileURL(file(name)).href, file: file(name) })
    }
    const own = new Set(fonts.map(fontId))
    for (const font of tools.fonts ?? []) {
      if (!own.has(fontId(font))) fonts.push({ ...font, url: pathToFileURL(font.path).href, file: font.path })
    }
    // FOP goes on to the next family in a list, without a warning, if it does not have a font, so every family
    // that the XSL-FO names must be one of these. FOP compares families without case.
    const families = new Set(fonts.map(({ family }) => family.toLowerCase()))
    refuseAll('The XSL-FO names fonts that are not in the job\'s fonts or the tools\' fonts', [...namedFamilies(fo)]
      .filter((family) => !families.has(family.toLowerCase())))
    await writeFile(file('fop.xconf'), fopConfig(fonts, imageBase, job.target.conformance))
    const laidOut = await refuseFailure('Apache FOP', fopProblems, () => tools.layout(file('document.fo'), file('fop.xconf'), file('document.if'), signal))
    const rendered = await refuseFailure('Apache FOP', fopProblems, () => tools.render(file('document.if'), file('fop.xconf'), file('document.pdf'), signal))
    refuseAll('Apache FOP reported problems', [...fopProblems(laidOut), ...fopProblems(rendered)])

    const pdf = await readFile(file('document.pdf'))
    const laidOutBytes = await readFile(file('document.if'))
    const intermediate = laidOutBytes.toString('utf8')
    const pages = readLaidOutPages(intermediate, watermarkImage)
    /** Require a job preset on every page, or use the selected page master for status-driven drafts. */
    refuseAll('Some pages do not have the expected watermark', pages.flatMap(({ master, watermarks }, index) => {
      const expected = Number(job.watermark !== undefined || watermarkMasters.has(master))
      return watermarks === expected ? [] : [`page ${index + 1} has ${watermarks} ${watermarkLabel} watermarks; expected ${expected}`]
    }))
    const watermarks = pages.reduce((count, page) => count + page.watermarks, 0)
    /** FOP lists both page backgrounds and ordinary graphics as images. Check the ordinary images on their own. */
    const graphics = fo.match(/<fo:(?:external-graphic|instream-foreign-object)\b/g)?.length ?? 0
    const placed = (intermediate.match(/<(?:image|foreign-object)\b/g)?.length ?? 0) - watermarks
    refuseAll('Some images are missing from the finished PDF', placed === graphics ? [] : [`the XSL-FO has ${graphics} images, but FOP laid out ${placed}`])
    const { printed, markings, embedded } = checkPdf(pdf, { expected: readExpectedText(fo), pages, document, marks, page, numbers })
    const images = [...document.images]
    if (watermarks) images.push(watermarkImage)
    if (!layout) return { pdf, tools: versions, hashes, images }
    const { regions, structure, glyphs, fonts: usedFonts, images: usedImages, problems } = readRegions({ fo, intermediate, printed, ...document })
    refuseAll('The finished PDF does not match the pages that FOP laid out, so where each part is printed cannot be given', problems)
    return {
      pdf, tools: versions, hashes, images, intermediate: laidOutBytes, glyphs,
      resources: await readResources({ fonts, usedFonts, embedded, imageBytes, usedImages }),
      layout: {
        pages: printed.pages.map(({ width, height }, index) => ({ page: index + 1, width, height, marking: marks ? markings[index] || null : null })),
        regions,
        structure
      }
    }
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
}

/**
 * The files that FOP's laid-out pages use, so that a program can draw them without looking for fonts or images of its
 * own: { fonts: [{ id, family, style, weight, name, sha256, bytes }], images: [{ id, mediaType, sha256, bytes }] }.
 * A font's id is how FOP's laid-out pages name it, such as "Liberation Serif,italic,400", and its name is its
 * PostScript name, as the PDF names it. An image's id is its relative path as named by FOP, including the staged
 * watermark when used. The fonts are checked against the fonts in the PDF.
 */
async function readResources({ fonts, usedFonts, embedded, imageBytes, usedImages }) {
  const digest = (bytes) => createHash('sha256').update(bytes).digest('hex')
  const byId = new Map(fonts.map((font) => [fontId(font).toLowerCase(), font]))
  const problems = []
  const used = []
  for (const id of usedFonts) {
    const font = byId.get(id.toLowerCase())
    if (!font) problems.push(`FOP printed text in ${id}, which is not one of the fonts it was given`)
    else if (!used.includes(font)) used.push(font)
  }
  const resources = { fonts: [], images: [] }
  for (const font of used) {
    const bytes = await readFile(font.file)
    const name = postScriptName(bytes)
    resources.fonts.push({ id: fontId(font), family: font.family, style: font.style, weight: font.weight, name: name ?? null, sha256: digest(bytes), bytes })
  }
  const names = new Set(resources.fonts.map(({ name }) => name?.replace(/\s/g, '')))
  for (const name of embedded) if (!names.has(name)) problems.push(`the PDF has the font ${name}, but FOP's laid-out pages do not use it`)
  for (const { id, name } of resources.fonts) if (!name || !embedded.has(name.replace(/\s/g, ''))) problems.push(`FOP's laid-out pages use ${id}, but the PDF does not have it`)
  refuseAll('The fonts in the finished PDF are not the fonts that FOP laid the pages out with', problems)
  for (const id of usedImages) {
    const bytes = imageBytes.get(id)
    if (!bytes) throw new Error(`FOP's laid-out pages refer to an unstaged image: ${id}`)
    resources.images.push({ id, mediaType: imageType(bytes), sha256: digest(bytes), bytes })
  }
  return resources
}

/**
 * Refuses tool-reported input problems while preserving resource failures and process termination as runtime errors.
 * @param {string} tool Tool name for ordinary input diagnostics.
 * @param {function(string): string[]} problems Extracts actionable input problems from the tool output.
 * @param {function(): Promise<string>} run Starts the selected publishing stage.
 * @returns {Promise<string>} Output from a successful tool invocation.
 */
async function refuseFailure(tool, problems, run) {
  try {
    return await run()
  } catch (error) {
    if (error?.code === 'ERR_JAVA_OUT_OF_MEMORY' || error?.signal) throw error
    if (typeof error?.output !== 'string') throw error
    const found = problems(error.output)
    refuseAll(`${tool} failed`, found.length ? found : [error.message])
    throw error
  }
}

// FOP names a font by its family, weight and style, so they must be ones that it has.
function refuseFontNames(fonts = []) {
  refuseAll('The job\'s fonts must be named as FOP names them', fonts.flatMap((font, index) => [
    ...(fontWeight(font.weight) ? [] : [`fonts[${index}].weight must be normal, bold or 100 to 900, not ${font.weight}`]),
    ...([undefined, 'normal', 'italic', 'oblique'].includes(font.style) ? [] : [`fonts[${index}].style must be normal, italic or oblique, not ${font.style}`])
  ]))
}

// The font families in the value of a font-family property.
const familiesIn = (value) => decode(value).split(',').map((item) => item.trim().replace(/^(["'])(.*)\1$/, '$2').trim()).filter(Boolean)

// The font families that the XSL-FO names, in the order it names them.
function namedFamilies(fo) {
  return new Set([...fo.matchAll(/\sfont-family=(["'])(.*?)\1/g)].flatMap(([, , value]) => familiesIn(value)))
}

// FOP prints the generic families with its own fonts, which it does not embed, even when its configuration
// substitutes others for them. So they are replaced in the XSL-FO with Sheetfed's default fonts.
function replaceGenericFamilies(fo) {
  return fo.replace(/(\sfont-family=)(["'])(.*?)\2/g, (all, start, quote, value) => {
    const families = familiesIn(value)
    if (!families.some((family) => GENERIC[family.toLowerCase()])) return all
    return `${start}"${escape(families.map((family) => GENERIC[family.toLowerCase()] ?? family).join(','))}"`
  })
}

// A font as FOP names it, such as "Liberation Serif,italic,700": its family, style and weight.
const fontId = ({ family, style, weight }) => `${family},${style},${weight}`

// Settings that only an HTML document can use.
function refuseHtmlSettings(job) {
  const used = ['scripts', 'style', 'allowQuirksMode'].filter((name) => job[name] !== undefined && !(Array.isArray(job[name]) && !job[name].length))
  for (const name of ['border', 'padding']) if (job.page?.[name] !== undefined) used.push(`page.${name}`)
  if (used.length) throw new JobError(`${used.join(', ')} can only be used with an HTML document. For DocBook, use styles: parameters, attribute sets and roles of the DocBook XSL stylesheets.`)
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
 * the usual one), endId: an id that the document does not use, for the end of the document, ids: the document's
 * own ids, parents: Map from each id to the id of the nearest element around it with one, or null, components: the
 * ids of the parts that start new pages, images: the paths of the images it uses }.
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
  const parents = new Map()
  const components = new Set()
  const images = new Set()
  let own
  const unused = (name) => {
    let id = name()
    while (ids.has(id)) id = name()
    ids.add(id)
    return id
  }
  try {
    readXml(source, { open(_, attributes) { if (attributes['xml:id'] !== undefined) ids.add(attributes['xml:id']) } })
    own = new Set(ids)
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
        /** A changed XML base can redirect a staged image or a stylesheet's document() call. */
        if (attributes['xml:base'] !== undefined) problems.push(`<${name}> has xml:base, which can redirect resource loading. Resolve resource paths before publishing.`)
        if (namespace === DOCBOOK && ['videodata', 'audiodata', 'textdata'].includes(local) && (attributes.fileref || attributes.entityref)) {
          problems.push(`<${name}> refers to ${attributes.fileref ?? attributes.entityref}. Only images can be in the document.`)
        }
        if (namespace === DOCBOOK && local === 'imagedata') {
          if (attributes.entityref !== undefined) problems.push(`<${name}> refers to the entity ${attributes.entityref}. Name the image with fileref.`)
          if (attributes.format === 'linespecific') problems.push(`<${name}> has format="linespecific", which puts the text of another file in the document. Put the text in the document instead.`)
          const path = attributes.fileref
          if (path !== undefined && IMAGE_PATH.test(path)) images.add(path)
          else if (path !== undefined) problems.push(`<${name}> refers to "${path}". Name an image in the job folder by its path, such as images/logo.png, with only letters, numbers, ".", "-" and "_" in each name.`)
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
        let id = attributes['xml:id']
        if (id === undefined && isComponent) {
          // xml:id is in the XML namespace, so it needs no declaration.
          id = unused(() => `sheetfed-part-${++count}`)
          insertions.push([at, ` xml:id="${id}"`])
        }
        if (id !== undefined) {
          markingOf.set(id, marking)
          parents.set(id, parent?.id ?? null)
          if (isComponent) components.add(id)
        }
        stack.push({ namespaces, marking, isComponent, isContainer: namespace === DOCBOOK && CONTAINERS.has(local), id: id ?? parent?.id ?? null })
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
  return { text, markingOf, endId: unused(() => `sheetfed-end${ends++ ? `-${ends}` : ''}`), ids: own, parents, components, images }
}

const xmlIdOf = (attributes) => (attributes['xml:id'] ? ` xml:id="${attributes['xml:id']}"` : '')

// Page masters with this prefix print the page turned the other way.
const TURNED = 'sheetfed-turned.'

// The ids of the parts that the job prints with the page turned. Only a part that starts new pages can be turned,
// because FOP cannot change the size of the page in the middle of a page sequence.
function turnedParts(parts = {}, page, { ids, components }) {
  const problems = []
  const turned = []
  const landscape = page.width > page.height
  for (const [id, { orientation }] of Object.entries(parts)) {
    if (!ids.has(id) || !components.has(id)) {
      problems.push(`page.parts.${id}: the document has no part with xml:id="${id}" that starts new pages. Only the document and the parts directly inside a set, book or part, such as chapters and appendices, can have pages of their own.`)
    } else if ((orientation === 'landscape') !== landscape && page.width !== page.height) turned.push(id)
  }
  refuseAll('The page settings cannot be used', problems)
  return turned
}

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
const pt = (value) => `${Math.round(value * 1000) / 1000}pt`

// The parameters that Sheetfed sets from the job's page. Styles cannot set them.
function pageParameters(page) {
  return {
    'page.width': pt(page.width), 'page.height': pt(page.height), 'double.sided': '0',
    'page.margin.top': '0pt', 'region.before.extent': pt(page.top), 'body.margin.top': pt(page.top),
    'page.margin.bottom': '0pt', 'region.after.extent': pt(page.bottom), 'body.margin.bottom': pt(page.bottom),
    'page.margin.inner': pt(page.left), 'page.margin.outer': pt(page.right), 'header.rule': '0', 'footer.rule': '0'
  }
}

/** Builds the highest-precedence stylesheet for job-controlled output settings. */
function mainStylesheet({ stylesheet, imports, roles, page, marks, endId, numbers, turned, watermark }) {
  const params = pageParameters(page)
  /** Reuse DocBook's background page masters for a document-wide preset. */
  if (watermark) {
    params['draft.mode'] = 'yes'
    params['draft.watermark.image'] = watermark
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
<xsl:stylesheet version="1.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform" xmlns:fo="http://www.w3.org/1999/XSL/Format"
  xmlns:d="http://docbook.org/ns/docbook" xmlns:fox="http://xmlgraphics.apache.org/fop/extensions" exclude-result-prefixes="d">
  <xsl:import href="${escape(pathToFileURL(stylesheet).href)}"/>
${imports.map((name) => `  <xsl:import href="${name}"/>`).join('\n')}
${Object.entries(params).map(([name, value]) => `  <xsl:param name="${name}">${value}</xsl:param>`).join('\n')}
  <xsl:template name="sheetfed.marking">${choose}</xsl:template>
  <xsl:template name="header.table">${band(page.top, marks ? '<xsl:call-template name="sheetfed.marking"/>' : '')}</xsl:template>
  <xsl:template name="footer.table">${band(page.bottom, marks || numbers ? footer : '')}</xsl:template>
  <!-- Pages are numbered from 1 at the first page to the last, so that every page number is the page in the PDF. -->
  <xsl:template name="page.number.format">1</xsl:template>
  <xsl:template name="initial.page.number">auto</xsl:template>
  <!-- The DocBook XSL stylesheets put the ids of some elements inside a line on nothing, such as those of links, bold
       text and inline images, so the part could not be found on the page. If what one of them makes does not have its
       id, the id is put on the one element it made, or on an inline around what it made. Block elements cannot be
       handled this way, because some of their templates add attributes to the element that their caller made. -->
  <xsl:template match="${[...INLINE, 'inlinemediaobject', 'para', 'simpara', 'member', 'listitem', 'thead', 'tbody', 'tfoot', 'footnote'].map((name) => `d:${name}[@xml:id]`).join(' | ')}" priority="10">
    <xsl:variable name="id" select="string(@xml:id)"/>
    <xsl:variable name="made"><xsl:next-match/></xsl:variable>
    <xsl:choose>
      <xsl:when test="$made//*[@id = $id] or not($made/node()[self::* or normalize-space()])"><xsl:copy-of select="$made/node()"/></xsl:when>
      <xsl:when test="count($made/*) = 1 and not($made/*/@id) and not($made/text()[normalize-space()])">
        <xsl:for-each select="$made/*"><xsl:copy><xsl:attribute name="id"><xsl:value-of select="$id"/></xsl:attribute><xsl:copy-of select="@*|node()"/></xsl:copy></xsl:for-each>
      </xsl:when>
      <xsl:when test="$made/*[self::fo:block or self::fo:block-container or self::fo:table or self::fo:table-and-caption or self::fo:list-block]"><fo:block id="{$id}"><xsl:copy-of select="$made/node()"/></fo:block></xsl:when>
      <xsl:otherwise><fo:inline id="{$id}"><xsl:copy-of select="$made/node()"/></fo:inline></xsl:otherwise>
    </xsl:choose>
  </xsl:template>
  <!-- A title is printed in the contents and running headers too, but with anchors only where it heads its part. -->
  <xsl:template match="d:title[@xml:id] | d:subtitle[@xml:id]" mode="title.markup">
    <xsl:param name="allow-anchors" select="0"/>
    <xsl:choose>
      <xsl:when test="$allow-anchors != 0"><fo:inline id="{@xml:id}"><xsl:apply-imports><xsl:with-param name="allow-anchors" select="$allow-anchors"/></xsl:apply-imports></fo:inline></xsl:when>
      <xsl:otherwise><xsl:apply-imports><xsl:with-param name="allow-anchors" select="$allow-anchors"/></xsl:apply-imports></xsl:otherwise>
    </xsl:choose>
  </xsl:template>
  <!-- They do not give FOP an image's text alternative either, which FOP needs for a tagged PDF. -->
  <xsl:template match="d:imagedata">
    <xsl:variable name="object" select="ancestor::*[self::d:mediaobject or self::d:inlinemediaobject][1]"/>
    <xsl:variable name="alt" select="normalize-space(($object/d:alt | $object/d:textobject/d:phrase)[1])"/>
    <xsl:variable name="made"><xsl:apply-imports/></xsl:variable>
    <xsl:apply-templates select="$made/node()" mode="sheetfed.alt"><xsl:with-param name="alt" select="$alt"/></xsl:apply-templates>
  </xsl:template>
  <xsl:template match="fo:external-graphic" mode="sheetfed.alt">
    <xsl:param name="alt"/>
    <xsl:copy><xsl:copy-of select="@*"/><xsl:if test="$alt != ''"><xsl:attribute name="fox:alt-text"><xsl:value-of select="$alt"/></xsl:attribute></xsl:if><xsl:copy-of select="node()"/></xsl:copy>
  </xsl:template>
  <xsl:template match="node()" mode="sheetfed.alt">
    <xsl:param name="alt"/>
    <xsl:copy><xsl:copy-of select="@*"/><xsl:apply-templates select="node()" mode="sheetfed.alt"><xsl:with-param name="alt" select="$alt"/></xsl:apply-templates></xsl:copy>
  </xsl:template>
${turned.length ? `  <!-- Each part that the job turns, and everything in it, is printed on turned copies of the page masters. -->
  <xsl:template name="select.user.pagemaster">
    <xsl:param name="element"/>
    <xsl:param name="pageclass"/>
    <xsl:param name="default-pagemaster"/>
    <xsl:choose>
      <xsl:when test="ancestor-or-self::*[${turned.map((id) => `@xml:id = '${id}'`).join(' or ')}]"><xsl:value-of select="concat('${TURNED}', $default-pagemaster)"/></xsl:when>
      <xsl:otherwise><xsl:value-of select="$default-pagemaster"/></xsl:otherwise>
    </xsl:choose>
  </xsl:template>
` : ''}${roleTemplates(roles)}
</xsl:stylesheet>
`
}

/**
 * Configures FOP with only the supplied fonts and the document's resource base.
 * @param {Array<{url: string, family: string, weight: string, style: string}>} fonts Explicit font faces.
 * @param {string} base File URL of the folder containing the document's images.
 * @param {string} [conformance] Requested PDF/A profile, when archival output is enabled.
 * @returns {string} Complete FOP configuration XML.
 */
function fopConfig(fonts, base, conformance) {
  const embedded = fonts.map(({ url, family, weight, style }) =>
    `<font${conformance === 'PDF/A-1b' ? ' embedding-mode="full"' : ''} embed-url="${escape(url)}" kerning="yes"><font-triplet name="${escape(family)}" style="${escape(style)}" weight="${weight}"/></font>`).join('')
  return `<?xml version="1.0" encoding="UTF-8"?>
<fop version="1.0">
  <base>${escape(base)}</base>
  <!-- FOP's default font cache is shared across processes and can be read during another job's write. -->
  <use-cache>false</use-cache>
  <accessibility>true</accessibility>
  <renderers>
    <renderer mime="application/pdf">
      ${conformance ? `<pdf-a-mode>${conformance}</pdf-a-mode>` : ''}
      <version>1.4</version>
      <fonts>${embedded}</fonts>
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
    if (found && /Alternate text is missing on external-graphic/.test(found[1])) {
      return ['An image has no text alternative. Give each mediaobject and inlinemediaobject an <alt>, which screen readers read.']
    }
    // FOP prints such text in another font of the family.
    const font = found && /Font "([^"]*),([^",]*),(\d+)" not found/.exec(found[1])
    if (font) return [`No font was supplied for ${font[1]} in ${font[2]}, weight ${font[3]}. Add it to the job's fonts or the tools' fonts.`]
    return found ? [found[1]] : []
  }))]
}

const normalize = (text) => text.normalize('NFKC').toLowerCase().replace(/[\p{White_Space}\p{Cc}\p{Cf}]/gu, '')

function checkPdf(pdf, { expected, pages, document, marks, page, numbers }) {
  const printed = readPdf(pdf)
  if (printed.pages.length !== pages.length) throw new Error(`FOP laid out ${pages.length} pages but the PDF has ${printed.pages.length}.`)

  // A style can bring its own page masters, so every page must be the size that the job asks for: turned, in the
  // parts that the job turns.
  const size = ({ width, height }) => `${(width / UNITS.mm).toFixed(1)} × ${(height / UNITS.mm).toFixed(1)} mm`
  refuseAll('Every page must be the size that the job asks for', printed.pages.flatMap((printedPage, index) => {
    const wanted = pages[index].master.startsWith(TURNED) ? { width: page.height, height: page.width } : page
    return Math.abs(printedPage.width - wanted.width) > 0.05 || Math.abs(printedPage.height - wanted.height) > 0.05
      ? [`page ${index + 1} is ${size(printedPage)}, not ${size(wanted)}`] : []
  }))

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
  const markings = []
  pages.forEach(({ ids }, index) => {
    const names = new Set(ids.filter((id) => document.markingOf.has(id)).map((id) => document.markingOf.get(id)))
    if (names.size > 1) problems.push(`page ${index + 1} has parts of the document with different markings: ${[...names].map((name) => name || 'the usual marking').join(', ')}`)
    if (names.size === 1) current = [...names][0]
    markings.push(current)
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
  return { printed, markings, embedded: new Set([...fonts.keys()].map((font) => /\/BaseFont\s*\/([^\s/[\]<>()]+)/.exec(printed.readDictionary(font))?.[1]?.replace(/^[A-Z]{6}\+/, '')).filter(Boolean)) }
}
