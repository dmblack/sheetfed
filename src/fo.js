/**
 * Reads what Sheetfed needs from the XSL-FO that it gives Apache FOP, and from FOP's intermediate format (the
 * laid-out pages). Both are written by tools, not people, so this reads only well-formed XML without a DTD, and
 * stops with an error on anything else, so that a check cannot be skipped.
 */

const NAME = /^[A-Za-z_][\w.-]*(?::[A-Za-z_][\w.-]*)?$/
const ENTITIES = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" }

export function decode(text) {
  return text.replace(/&(#x[0-9A-Fa-f]+|#\d+|\w+);/g, (match, name) => {
    if (name[0] === '#') return String.fromCodePoint(parseInt(name.slice(name[1] === 'x' ? 2 : 1), name[1] === 'x' ? 16 : 10))
    if (!(name in ENTITIES)) throw new Error(`The XML uses an unknown entity: ${match}`)
    return ENTITIES[name]
  })
}

/**
 * Calls open(name, attributes, at), text(text) and close(name) for each part of the XML, in order. Names keep
 * their prefixes, such as fo:block. at is where a new attribute could be added to the tag, in the source. Comments
 * and processing instructions are skipped.
 */
export function readXml(source, { open = () => {}, text = () => {}, close = () => {} }) {
  const fail = (what) => { throw new Error(`The XML cannot be read: ${what}.`) }
  const stack = []
  let at = 0
  while (at < source.length) {
    const tag = source.indexOf('<', at)
    if (tag === -1) {
      if (source.slice(at).trim()) fail('there is text after the end')
      break
    }
    if (tag > at) {
      if (!stack.length) {
        if (source.slice(at, tag).trim()) fail('there is text outside the root element')
      } else text(decode(source.slice(at, tag)))
    }
    if (source.startsWith('<!--', tag)) {
      at = source.indexOf('-->', tag) + 3
      if (at === 2) fail('a comment is not closed')
      continue
    }
    if (source.startsWith('<?', tag)) {
      at = source.indexOf('?>', tag) + 2
      if (at === 1) fail('a processing instruction is not closed')
      continue
    }
    if (source.startsWith('<!', tag)) fail('it has a DTD or CDATA section')
    const end = findTagEnd(source, tag) ?? fail('a tag is not closed')
    const body = source.slice(tag + 1, end)
    at = end + 1
    if (body.startsWith('/')) {
      const name = body.slice(1).trim()
      if (stack.pop() !== name) fail(`</${name}> does not match its opening tag`)
      close(name)
      continue
    }
    const empty = body.endsWith('/')
    const inside = empty ? body.slice(0, -1) : body
    const name = /^[^\s/>]+/.exec(inside)?.[0] ?? fail('a tag has no name')
    if (!NAME.test(name)) fail(`a tag has an invalid name: ${name}`)
    const attributes = {}
    const rest = inside.slice(name.length)
    const pattern = /\s+([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/y
    let position = 0
    for (let found; (found = pattern.exec(rest));) {
      attributes[found[1]] = decode(found[2] ?? found[3])
      position = pattern.lastIndex
    }
    if (rest.slice(position).trim()) fail(`<${name}> has attributes in an unexpected format`)
    stack.push(name)
    open(name, attributes, empty ? end - 1 : end)
    if (empty) {
      stack.pop()
      close(name)
    }
  }
  if (stack.length) fail(`<${stack.at(-1)}> is not closed`)
}

// The end of a tag, outside quoted attribute values.
function findTagEnd(source, from) {
  let quote = null
  for (let at = from + 1; at < source.length; at += 1) {
    const character = source[at]
    if (quote) {
      if (character === quote) quote = null
    } else if (character === '"' || character === "'") quote = character
    else if (character === '>') return at
  }
  return null
}

// FO elements that are not drawn on the pages, or whose text FOP replaces. Headers and footers (static content) are
// checked on their own: each sequence has them for several kinds of page, and each page shows one kind.
const NOT_PRINTED = new Set(['fo:layout-master-set', 'fo:declarations', 'fo:bookmark-tree', 'fo:title', 'fo:marker', 'fo:static-content'])
// FO elements that FOP does not tag on their own, so their text belongs to the element around them.
const UNTAGGED = new Set(['fo:wrapper', 'fo:character'])

/**
 * Returns the text that the pages must show, as the text check expects it: [[element, text, flags]].
 * Each piece is the text of one FO element that FOP tags, without the text of the elements inside it. element
 * describes where it is, by the nearest id. Headers and footers are left out.
 */
export function readExpectedText(fo) {
  const pieces = []
  const stack = []
  readXml(fo, {
    open(name, attributes) {
      const parent = stack.at(-1)
      stack.push({
        name,
        id: attributes.id ?? parent?.id ?? null,
        ignored: NOT_PRINTED.has(name) || parent?.ignored === true,
        text: '',
        // The element whose piece this element's text is part of.
        owner: UNTAGGED.has(name) && parent ? (parent.owner ?? parent) : null
      })
    },
    text(text) {
      const entry = stack.at(-1)
      if (entry && !entry.ignored) (entry.owner ?? entry).text += text
    },
    close() {
      const entry = stack.pop()
      if (entry.ignored || entry.owner || !entry.text.trim()) return
      const where = entry.id ? `${entry.name.replace(/^fo:/, '')} in ${entry.id}` : entry.name.replace(/^fo:/, '')
      pieces.push([where, entry.text, []])
    }
  })
  return pieces
}

/**
 * Reads each laid-out page's sequence index, page master, starting element IDs and watermark count.
 * @param {string} intermediate FOP's intermediate format.
 * @param {string} [watermarkImage] Relative image filename reserved for the managed watermark.
 * @returns {{sequence: number, master: string, ids: string[], watermarks: number}[]} Pages in layout order.
 */
export function readLaidOutPages(intermediate, watermarkImage) {
  const pages = []
  let sequence = -1
  readXml(intermediate, {
    /** Tracks page starts and records IDs and watermark draws on their page. */
    open(name, attributes) {
      if (name === 'page-sequence') sequence += 1
      else if (name === 'page') pages.push({ sequence, master: attributes['page-master-name'] ?? '', ids: [], watermarks: 0 })
      else if (name === 'id' && attributes.name && pages.length) pages.at(-1).ids.push(attributes.name)
      else if (name === 'image' && watermarkImage && attributes['xlink:href'] === watermarkImage && pages.length) pages.at(-1).watermarks += 1
    }
  })
  return pages
}

/**
 * Adds a copy of each page master and page sequence master, with the page turned: its width and height swapped. The
 * copies are named with prefix, and refer to each other. Margins stay where they are, so the top margin is still at
 * the top of the turned page.
 */
export function addTurnedPageMasters(fo, prefix) {
  const set = /<fo:layout-master-set\b[^>]*>([^]*?)<\/fo:layout-master-set>/.exec(fo)
  if (!set) throw new Error('The XSL-FO has no page masters.')
  const copies = [...set[1].matchAll(/<fo:(simple-page-master|page-sequence-master)\b[^>]*>[^]*?<\/fo:\1>/g)].map(([master, kind]) => {
    let copy = master.replace(/\b(master-name|master-reference)="([^"]*)"/g, (_, key, name) => `${key}="${prefix}${name}"`)
    if (kind === 'simple-page-master') {
      const width = /\bpage-width="([^"]*)"/.exec(master)?.[1]
      const height = /\bpage-height="([^"]*)"/.exec(master)?.[1]
      if (width === undefined || height === undefined) throw new Error('A page master in the XSL-FO has no page size.')
      copy = copy.replace(/\bpage-width="[^"]*"/, `page-width="${height}"`).replace(/\bpage-height="[^"]*"/, `page-height="${width}"`)
    }
    return copy
  })
  const end = set.index + set[0].length - '</fo:layout-master-set>'.length
  return `${fo.slice(0, end)}${copies.join('')}${fo.slice(end)}`
}

/**
 * Returns the page numbers and links in the XSL-FO that refer to an id that it does not have. FOP prints nothing for
 * such a page number, and makes a link that goes nowhere, without a warning.
 */
export function findBrokenReferences(fo) {
  const ids = new Set()
  const references = []
  readXml(fo, {
    open(name, attributes) {
      if (attributes.id !== undefined) ids.add(attributes.id)
      for (const key of ['ref-id', 'internal-destination']) {
        if (attributes[key] !== undefined) references.push({ id: attributes[key], where: `<${name}> ${key}="${attributes[key]}"` })
      }
    }
  })
  return [...new Set(references.filter(({ id }) => !ids.has(id)).map(({ where }) => where))]
}

/**
 * Removes the named destinations that the DocBook XSL stylesheets make for ids that they then put on no element, such
 * as the id of an inline image. A named destination only lets a link from outside the PDF open it at that place, so
 * nothing is printed differently. Page numbers and links inside the document are kept, and checked.
 */
export function removeLostDestinations(fo) {
  const ids = placedIds(fo)
  // Saxon can declare the namespace on the element itself, before internal-destination.
  return fo.replace(/<fox:destination\b[^>]*?\sinternal-destination="([^"]*)"[^>]*\/>/g, (tag, id) => (ids.has(id) ? tag : ''))
}

/**
 * Points each link, page number and bookmark that refers to an id of the document that the XSL-FO has no place for
 * to the nearest element around it that has one. The DocBook XSL stylesheets put some ids on no element, such as
 * those of titles, links and table bodies, so a link to them in a valid document would go nowhere. A title's section
 * starts where the title does, but a page number can be that of the element around it. parents is a Map from each
 * id of the document to the nearest id around it. A reference to an id that is not in the document is not changed,
 * so that it is still found.
 */
export function retargetReferences(fo, parents) {
  const ids = placedIds(fo)
  const placed = (id) => {
    let at = id
    while (at !== null && at !== undefined && !ids.has(at)) at = parents.get(at)
    return at ?? id
  }
  return fo.replace(/(<fo:(?:basic-link|page-number-citation|page-number-citation-last|bookmark)\b[^>]*?\s(?:internal-destination|ref-id)=")([^"]*)"/g,
    (all, start, id) => (parents.has(id) && !ids.has(id) ? `${start}${placed(id)}"` : all))
}

// The ids that FOP can find in the XSL-FO. FOP 2.10 makes no destination for the id of a table row or of a table's
// header, footer or body.
const placedIds = (fo) => new Set([...fo.matchAll(/<fo:(?!table-(?:row|header|footer|body)[\s>/])[^>]*?\sid="([^"]*)"/g)].map(([, id]) => id))
