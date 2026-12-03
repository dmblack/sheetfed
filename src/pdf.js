import { inflateSync } from 'node:zlib'

const multiply = ([a, b, c, d, e, f], [A, B, C, D, E, F]) => [
  a * A + b * C, a * B + b * D, c * A + d * C, c * B + d * D, e * A + f * C + E, e * B + f * D + F
]
const IDENTITY = [1, 0, 0, 1, 0, 0]
const TOKEN = /<<[^>]*>>|<([0-9A-Fa-f\s]*)>|\((?:\\[^]|[^\\()])*\)|[[\]]|\/[^\s/[\]<>()]*|[-+]?(?:\d+\.?\d*|\.\d+)|[A-Za-z'"][A-Za-z0-9*'"]*/g

/**
 * Reads what Sheetfed needs from a PDF made by Chromium. This is not a general PDF reader: it stops with
 * an error if the PDF contains something it does not expect, so that a check cannot be skipped.
 *
 * pages         [{ width, height }], in points.
 * destinations  Map from each link target's id to its page number, starting at 0.
 * readItems     Returns the text and images on a page: [{ kind, bottom, top, missing }]. Positions are in
 *               points from the bottom of the page. missing is true for text without a usable character.
 * readLinkPages Returns a map from each link target's id to the pages where its links' text is printed.
 * index         The newest index: { start, trailer, size }. Used to add an update to the end of the PDF.
 * readDictionary  Returns an object's dictionary as text.
 */
export function readPdf(pdf) {
  const text = pdf.toString('latin1')
  const fail = (what) => { throw new Error(`Cannot check the PDF made by this browser: ${what}.`) }

  const start = Number(/startxref\s+(\d+)\s+%%EOF\s*$/.exec(text.slice(-200))?.[1] ?? fail('it has no index'))
  // Reads the newest index first, then each older one that it points to with /Prev. Newer entries win.
  const offsets = []
  let trailer
  for (let at = start, seen = new Set(); at !== null;) {
    if (seen.has(at)) fail('its index refers to itself')
    seen.add(at)
    let position = at + (/^xref\s+/.exec(text.slice(at, at + 10)) ?? fail('its index is in a different format'))[0].length
    for (let section; (section = /^(\d+) (\d+)\s+/.exec(text.slice(position, position + 40)));) {
      position += section[0].length
      for (let entry = 0; entry < Number(section[2]); entry += 1) {
        const line = text.slice(position + entry * 20, position + entry * 20 + 20)
        if (!/^\d{10} \d{5} [nf]\s{2}$/.test(line)) fail('an index entry is in a different format')
        offsets[Number(section[1]) + entry] ??= line[17] === 'n' ? Number(line.slice(0, 10)) : null
      }
      position += Number(section[2]) * 20
    }
    const dictionary = (/^trailer\s*(<<[^]*?>>)\s*startxref/.exec(text.slice(position)) ?? fail('its index has no trailer'))[1]
    trailer ??= dictionary
    const previous = /\/Prev\s+(\d+)/.exec(dictionary)
    at = previous ? Number(previous[1]) : null
  }
  const objects = new Map()
  function readObject(number) {
    if (!objects.has(number)) {
      const at = offsets[number] ?? fail(`object ${number} is missing`)
      const source = text.slice(at, text.indexOf('endobj', at))
      const open = /^(\d+) 0 obj\s*/.exec(source)
      if (Number(open?.[1]) !== number) fail(`object ${number} is missing`)
      const stream = />>\s*stream\r?\n/.exec(source)
      objects.set(number, {
        dictionary: stream ? source.slice(open[0].length, stream.index + 2) : source.slice(open[0].length),
        streamStart: stream ? at + stream.index + stream[0].length : null
      })
    }
    return objects.get(number)
  }
  const reference = (dictionary, name) => {
    const found = new RegExp(`/${name}\\s+(\\d+) 0 R`).exec(dictionary)
    return found ? Number(found[1]) : null
  }
  function readStream({ dictionary, streamStart }) {
    const length = Number(/\/Length (\d+)/.exec(dictionary)?.[1] ?? fail('a stream has no length'))
    const bytes = pdf.subarray(streamStart, streamStart + length)
    if (!/\/Filter/.test(dictionary)) return bytes.toString('latin1')
    if (!/\/Filter\s*\/FlateDecode/.test(dictionary)) fail('its content uses a different type of compression')
    return inflateSync(bytes).toString('latin1')
  }
  // Returns a map such as X5 => 5 from /XObject <</X5 5 0 R>>.
  function readResources({ dictionary }, name) {
    const shared = reference(dictionary, 'Resources')
    const source = shared === null ? dictionary : readObject(shared).dictionary
    const list = new RegExp(`/${name}\\s*<<([^>]*)>>`).exec(source)?.[1] ?? ''
    return new Map([...list.matchAll(/\/(\S+) (\d+) 0 R/g)].map(([, key, number]) => [key, Number(number)]))
  }

  const catalog = readObject(reference(trailer, 'Root') ?? fail('it has no root')).dictionary
  const pageNumbers = []
  function addPages(number) {
    const { dictionary } = readObject(number)
    if (!/\/Type\s*\/Pages\b/.test(dictionary)) return pageNumbers.push(number)
    for (const [, kid] of (/\/Kids\s*\[([^\]]*)\]/.exec(dictionary)?.[1] ?? '').matchAll(/(\d+) 0 R/g)) addPages(Number(kid))
  }
  addPages(reference(catalog, 'Pages') ?? fail('it has no pages'))
  const pages = pageNumbers.map((number) => {
    const box = /\/MediaBox\s*\[0 0 ([\d.]+) ([\d.]+)\]/.exec(readObject(number).dictionary) ?? fail('a page has no size')
    return { width: Number(box[1]), height: Number(box[2]) }
  })
  if (!pages.length) fail('it has no pages')

  function readName(name) {
    const encoded = name.replace(/#([0-9A-Fa-f]{2})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    try { return decodeURIComponent(encoded) } catch { return encoded }
  }
  const destinations = new Map()
  const list = reference(catalog, 'Dests')
  if (list !== null) {
    for (const [, name, page] of readObject(list).dictionary.matchAll(/\/([^\s/[\]<>()]+)\s*\[(\d+) 0 R/g)) {
      destinations.set(readName(name), pageNumbers.indexOf(Number(page)))
    }
  }

  // The structure tree connects each link to its printed text, and the text to its page.
  function readLinkPages() {
    const targets = new Map()
    for (const page of pageNumbers) {
      const list = /\/Annots\s*\[([^\]]*)\]/.exec(readObject(page).dictionary)?.[1] ?? ''
      for (const [, number] of list.matchAll(/(\d+) 0 R/g)) {
        const name = /\/Dest\s*\/([^\s/[\]<>()]+)/.exec(readObject(Number(number)).dictionary)?.[1]
        if (name) targets.set(Number(number), readName(name))
      }
    }
    const found = new Map()
    if (!targets.size) return found
    // Each entry is an element and the links that contain it.
    const waiting = [[reference(catalog, 'StructTreeRoot') ?? fail('it has no structure'), []]]
    while (waiting.length) {
      const [number, parents] = waiting.pop()
      const source = readObject(number).dictionary.trim().slice(2, -2)
      const ownPage = reference(source.replace(/<<[^<>]*>>/g, ''), 'Pg')
      const kids = /\/K\s*(?:\[([^\]]*)\]|(<<[^<>]*>>|\d+ 0 R|\d+))/.exec(source)
      const entries = [...(kids?.[1] ?? kids?.[2] ?? '').matchAll(/<<([^<>]*)>>|(\d+) 0 R|(\d+)/g)]
      const links = [...parents]
      for (const [, entry] of entries) {
        const link = entry && targets.get(reference(entry, 'Obj'))
        if (link && !links.includes(link)) links.push(link)
      }
      for (const [, entry, child, content] of entries) {
        if (child) waiting.push([Number(child), links])
        else if (content || /\/MCID/.test(entry)) {
          const page = pageNumbers.indexOf((entry && reference(entry, 'Pg')) || ownPage)
          if (links.length && page < 0) fail('some text has no page')
          for (const link of links) found.set(link, new Set([...(found.get(link) ?? []), page]))
        }
      }
    }
    return new Map([...found].map(([id, on]) => [id, [...on]]))
  }

  const cache = new Map()
  function readItems(page) {
    if (!cache.has(page)) cache.set(page, readPageItems(page))
    return cache.get(page)
  }
  function readPageItems(page) {
    const items = []
    const add = (kind, matrix, left, bottom, right, top, missing = false) => {
      const corners = [[left, bottom], [left, top], [right, bottom], [right, top]]
      const y = corners.map(([across, up]) => across * matrix[1] + up * matrix[3] + matrix[5])
      items.push({ kind, bottom: Math.min(...y), top: Math.max(...y), missing })
    }

    function readContent(object, base, depth) {
      if (depth > 50) fail('its content is nested too deeply')
      const images = readResources(object, 'XObject')
      const fonts = readResources(object, 'Font')
      const saved = []
      let current = base
      let line = IDENTITY
      let font = null
      let size = 0
      let values = []
      for (const [token, hex] of readStream(object).matchAll(TOKEN)) {
        if (hex !== undefined) { values.push(hex.replace(/\s/g, '')); continue }
        if (!/^[A-Za-z'"]/.test(token)) { values.push(token); continue }
        const numbers = () => values.slice(-6).map(Number)
        if (token === 'q') saved.push(current)
        else if (token === 'Q') current = saved.pop() ?? fail('its content is not balanced')
        else if (token === 'cm') current = multiply(numbers(), current)
        else if (token === 'BT') line = IDENTITY
        else if (token === 'Tm') line = numbers()
        else if (token === 'Td') line = multiply([1, 0, 0, 1, ...values.slice(-2).map(Number)], line)
        else if (token === 'Tf') {
          font = fonts.get(values.at(-2)?.slice(1)) ?? fail('a font is missing')
          size = Number(values.at(-1))
        } else if (token === 'Tj' || token === 'TJ') {
          const width = /\/Subtype\s*\/Type0/.test(readObject(font ?? fail('text has no font')).dictionary) ? 4 : 2
          const codes = values.filter((value) => /^[0-9A-Fa-f]+$/.test(value)).join('')
          const glyphs = codes.match(new RegExp(`.{${width}}`, 'g')) ?? (codes ? fail('text has an unexpected format') : [])
          if (values.some((value) => value.startsWith('('))) fail('text has an unexpected format')
          const missing = glyphs.some((glyph) => /^0+$/.test(glyph))
          // The exact width only matters for rotated text.
          add('text', multiply(line, current), 0, -0.25 * size, glyphs.length * size * 0.6, 0.85 * size, missing)
        } else if (['TD', 'T*', "'", '"', 'BI'].includes(token)) fail(`it uses the ${token} command`)
        else if (token === 'Do') {
          const item = readObject(images.get(values.at(-1)?.slice(1)) ?? fail('an image is missing'))
          if (/\/Subtype\s*\/Image/.test(item.dictionary)) add('image', current, 0, 0, 1, 1)
          else {
            const own = /\/Matrix\s*\[([^\]]*)\]/.exec(item.dictionary)?.[1].trim().split(/\s+/).map(Number) ?? IDENTITY
            readContent(item, multiply(own, current), depth + 1)
          }
        }
        values = []
      }
    }
    const { dictionary } = readObject(pageNumbers[page])
    const content = reference(dictionary, 'Contents') ?? fail('a page has no content')
    readContent({ ...readObject(content), dictionary: dictionary + readObject(content).dictionary }, IDENTITY, 0)
    return items
  }

  const readDictionary = (number) => readObject(number).dictionary
  return { pages, destinations, readItems, readLinkPages, index: { start, trailer, size: offsets.length }, readDictionary }
}
