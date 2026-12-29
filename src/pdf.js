import { inflateSync } from 'node:zlib'

const multiply = ([a, b, c, d, e, f], [A, B, C, D, E, F]) => [
  a * A + b * C, a * B + b * D, c * A + d * C, c * B + d * D, e * A + f * C + E, e * B + f * D + F
]
const IDENTITY = [1, 0, 0, 1, 0, 0]
// The commands that end a path, and so start a clip made with it.
const PAINT = new Set(['n', 'S', 's', 'f', 'F', 'f*', 'B', 'B*', 'b', 'b*'])
const apply = ([a, b, c, d, e, f], x, y) => [a * x + c * y + e, b * x + d * y + f]
const intersect = (one, two) => [Math.max(one[0], two[0]), Math.max(one[1], two[1]), Math.min(one[2], two[2]), Math.min(one[3], two[3])]
const TOKEN = /<<(?:[^<>()]|<[0-9A-Fa-f\s]*>|\((?:\\[^]|[^\\()])*\))*>>|<([0-9A-Fa-f\s]*)>|\((?:\\[^]|[^\\()])*\)|[[\]]|\/[^\s/[\]<>()]*|[-+]?(?:\d+\.?\d*|\.\d+)|[A-Za-z'"][A-Za-z0-9*'"]*/g

/**
 * Reads what Sheetfed needs from a PDF made by Chromium. This is not a general PDF reader: it stops with
 * an error if the PDF contains something it does not expect, so that a check cannot be skipped.
 *
 * pages         [{ width, height }], in points.
 * destinations  Map from each link target's id to its page number, starting at 0.
 * readItems     Returns the text and images on a page: [{ kind, bottom, top, missing }]. Positions are in
 *               points from the bottom of the page. missing is true for text without a usable character.
 * readText      Returns the text drawn on a page, in the order it is drawn: [{ text, mcid, stream, clipped,
 *               unknown, block, clip, shape }]. mcid links it to the structure, or is null. stream is the form it
 *               is in, if that form has its own links, or null. clipped is true for text drawn inside a clip, such
 *               as the page's content area. unknown is true if a character cannot be identified. block numbers
 *               each text object (BT to ET) on the page, such as one line of a piece of text or a shadow of it.
 *               clip is a box around the part of the page where it can be seen, shape() returns where each
 *               of its glyphs is, and cells() the space that each glyph takes up.
 * readStructure Returns each piece of text in the structure, in reading order: [{ type, parts }], or null if
 *               the PDF has no structure. Each part is [page, mcid, stream]. A piece that continues on another
 *               page has a part on each page.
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
    // Chromium writes the length in the stream's dictionary. FOP writes it as a separate object.
    const found = /\/Length\s+(\d+)(\s+0\s+R)?/.exec(dictionary) ?? fail('a stream has no length')
    const length = Number(found[2] ? readObject(Number(found[1])).dictionary.trim() : found[1])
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
    let block = 0
    const add = (kind, matrix, left, bottom, right, top, extra) => {
      const corners = [[left, bottom], [left, top], [right, bottom], [right, top]]
      const y = corners.map(([across, up]) => across * matrix[1] + up * matrix[3] + matrix[5])
      items.push({ kind, bottom: Math.min(...y), top: Math.max(...y), missing: false, ...extra })
    }

    // marks holds the marked content around the current command. The innermost MCID links it to the structure.
    // An MCID inside a form belongs to that form, which is stream. clipped is true inside a clip, such as the one
    // Chromium puts around each page's content area. clip is a box around the area that can be seen, in points:
    // [left, bottom, right, top]. Each clip path counts as its box, so the area can be larger than it really is.
    function readContent(object, base, depth, marks, clippedBase, clipBase, stream) {
      if (depth > 50) fail('its content is nested too deeply')
      const images = readResources(object, 'XObject')
      const fonts = readResources(object, 'Font')
      const saved = []
      let current = base
      let clipped = clippedBase
      let clip = clipBase
      let path = null
      let clipping = false
      let line = IDENTITY
      let text = IDENTITY
      let font = null
      let size = 0
      let values = []
      const point = (x, y) => {
        const across = current[0] * x + current[2] * y + current[4]
        const up = current[1] * x + current[3] * y + current[5]
        if (!path) path = [across, up, across, up]
        else {
          if (across < path[0]) path[0] = across
          if (up < path[1]) path[1] = up
          if (across > path[2]) path[2] = across
          if (up > path[3]) path[3] = up
        }
      }
      for (const [token, hex] of readStream(object).matchAll(TOKEN)) {
        if (hex !== undefined) { values.push(`<${hex.replace(/\s/g, '')}>`); continue }
        if (!/^[A-Za-z'"]/.test(token)) { values.push(token); continue }
        const numbers = (count = 6) => values.slice(-count).map(Number)
        if (token === 'BDC' || token === 'BMC') {
          const properties = token === 'BDC' ? values.at(-1) ?? '' : ''
          const mcid = /\/MCID\s+(\d+)/.exec(properties)?.[1]
          if (/\/ActualText\b/.test(properties)) {
            // The text that the glyphs inside show, for glyphs that do not each have their own characters.
            const [, hex, literal] = /\/ActualText\s*(?:<([0-9A-Fa-f\s]*)>|\(((?:\\[^]|[^\\()])*)\))/.exec(properties)
              ?? fail('it has text in an unexpected format')
            marks.push({ actual: readString(hex === undefined ? readLiteral(literal) : Buffer.from(hex.replace(/\s/g, ''), 'hex')) })
          } else marks.push(mcid === undefined ? null : { mcid: Number(mcid), stream })
        } else if (token === 'EMC') {
          if (!marks.length) fail('its marked content is not balanced')
          marks.pop()
        } else if (token === 'q') saved.push([current, clipped, clip])
        else if (token === 'Q') [current, clipped, clip] = saved.pop() ?? fail('its content is not balanced')
        else if (token === 'cm') current = multiply(numbers(), current)
        else if (token === 'm' || token === 'l') point(...numbers(2))
        else if (token === 'c' || token === 'v' || token === 'y') {
          const list = numbers(token === 'c' ? 6 : 4)
          for (let at = 0; at < list.length; at += 2) point(list[at], list[at + 1])
        } else if (token === 're') {
          const [x, y, width, height] = numbers(4)
          for (const [across, up] of [[x, y], [x + width, y], [x, y + height], [x + width, y + height]]) point(across, up)
        } else if (token === 'W' || token === 'W*') {
          clipped = true
          clipping = true
        } else if (PAINT.has(token)) {
          // A clip starts when the path is used.
          if (clipping) clip = intersect(clip, path ?? [0, 0, 0, 0])
          clipping = false
          path = null
        } else if (token === 'BT') {
          line = IDENTITY
          text = IDENTITY
          block += 1
        } else if (token === 'Tm') {
          line = numbers()
          text = line
        } else if (token === 'Td') {
          line = multiply([1, 0, 0, 1, ...numbers(2)], line)
          text = line
        } else if (token === 'Tf') {
          font = fonts.get(values.at(-2)?.slice(1)) ?? fail('a font is missing')
          size = Number(values.at(-1))
        } else if (token === 'Tj' || token === 'TJ') {
          const { bytes, widths } = readWidths(font ?? fail('text has no font'))
          if (values.some((value) => value.startsWith('('))) fail('text has an unexpected format')
          // Each glyph's start and advance across the text, in points before the text matrix.
          const glyphs = []
          const starts = []
          const advances = []
          let across = 0
          for (const value of token === 'Tj' ? values.slice(-1) : values.slice(values.lastIndexOf('[') + 1)) {
            if (/^[-+.\d]/.test(value)) { across -= (Number(value) / 1000) * size; continue }
            if (!value.startsWith('<')) continue
            /** Treat a zero-byte hexadecimal string as an operand with no glyphs or advance. */
            for (const glyph of value.slice(1, -1).match(new RegExp(`.{${bytes * 2}}`, 'g')) ?? (value === '<>' ? [] : fail('text has an unexpected format'))) {
              const advance = widths(parseInt(glyph, 16)) * size
              glyphs.push(glyph)
              starts.push(across)
              advances.push(advance)
              across += advance
            }
          }
          const missing = glyphs.some((glyph) => /^0+$/.test(glyph))
          const mark = marks.findLast((item) => item?.mcid !== undefined)
          const actual = marks.findLast((item) => item?.actual !== undefined) ?? null
          const matrix = multiply(text, current)
          add('text', matrix, 0, -0.25 * size, Math.max(across, 0), 0.85 * size, {
            missing, font, glyphs, mcid: mark?.mcid ?? null, stream: mark?.stream ?? null, clipped, actual, block,
            matrix, size, starts, advances, clip
          })
          text = multiply([1, 0, 0, 1, across, 0], text)
        } else if (['TD', 'T*', "'", '"', 'BI', 'Tc', 'Tw', 'Tz', 'Ts'].includes(token)) fail(`it uses the ${token} command`)
        else if (token === 'Do') {
          const number = images.get(values.at(-1)?.slice(1)) ?? fail('an image is missing')
          const item = readObject(number)
          if (/\/Subtype\s*\/Image/.test(item.dictionary)) add('image', current, 0, 0, 1, 1)
          else {
            const own = /\/Matrix\s*\[([^\]]*)\]/.exec(item.dictionary)?.[1].trim().split(/\s+/).map(Number) ?? IDENTITY
            const matrix = multiply(own, current)
            // A form is clipped to its box.
            const box = /\/BBox\s*\[([^\]]*)\]/.exec(item.dictionary)?.[1].trim().split(/\s+/).map(Number)
            const corners = box && [[box[0], box[1]], [box[2], box[1]], [box[0], box[3]], [box[2], box[3]]].map(([x, y]) => apply(matrix, x, y))
            const formClip = corners ? intersect(clip, [
              Math.min(...corners.map(([x]) => x)), Math.min(...corners.map(([, y]) => y)),
              Math.max(...corners.map(([x]) => x)), Math.max(...corners.map(([, y]) => y))
            ]) : clip
            readContent(item, matrix, depth + 1, [...marks], clipped, formClip, number)
          }
        }
        values = []
      }
    }
    const { dictionary } = readObject(pageNumbers[page])
    const content = reference(dictionary, 'Contents') ?? fail('a page has no content')
    const marks = []
    const { width, height } = pages[page]
    readContent({ ...readObject(content), dictionary: dictionary + readObject(content).dictionary }, IDENTITY, 0, marks, false, [0, 0, width, height], null)
    if (marks.length) fail('its marked content is not balanced')
    return items
  }

  // A PDF text string is UTF-16 with a byte order mark, or otherwise one byte for each character.
  function readString(bytes) {
    if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes.subarray(2))
    return bytes.toString('latin1')
  }
  function readLiteral(source) {
    const escapes = { n: '\n', r: '\r', t: '\t', b: '\b', f: '\f' }
    const text = source.replace(/\\(?:([0-7]{1,3})|(\r\n|[\r\n])|([^]))/g, (_, octal, newline, other) => {
      if (octal) return String.fromCharCode(parseInt(octal, 8) & 0xff)
      if (newline) return ''
      return escapes[other] ?? other
    })
    return Buffer.from(text, 'latin1')
  }

  // Each font's map from character codes to text.
  const unicode = new Map()
  function readUnicode(font) {
    if (!unicode.has(font)) {
      const map = new Map()
      const source = reference(readObject(font).dictionary, 'ToUnicode')
      if (source !== null) {
        const cmap = readStream(readObject(source))
        const decode = (hex) => {
          const units = hex.replace(/\s/g, '').match(/.{4}/g) ?? []
          return String.fromCharCode(...units.map((unit) => parseInt(unit, 16)))
        }
        for (const [, list] of cmap.matchAll(/beginbfchar([^]*?)endbfchar/g)) {
          for (const [, code, text] of list.matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]*)>/g)) map.set(parseInt(code, 16), decode(text))
        }
        for (const [, list] of cmap.matchAll(/beginbfrange([^]*?)endbfrange/g)) {
          for (const [, low, high, text, array] of list.matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*(?:<([0-9A-Fa-f]*)>|\[([^\]]*)\])/g)) {
            const from = parseInt(low, 16)
            const to = parseInt(high, 16)
            if (to - from > 0xffff) fail('a font has an unexpected character map')
            const listed = array && [...array.matchAll(/<([0-9A-Fa-f]*)>/g)].map(([, item]) => decode(item))
            for (let code = from; code <= to; code += 1) {
              if (listed) {
                if (listed[code - from] !== undefined) map.set(code, listed[code - from])
                continue
              }
              // The last character of the range's text counts up with the code.
              const first = decode(text)
              map.set(code, first.slice(0, -1) + String.fromCharCode(first.charCodeAt(first.length - 1) + code - from))
            }
          }
        }
      }
      unicode.set(font, map)
    }
    return unicode.get(font)
  }
  // Each font's glyph advances, in text space units for a font size of 1, and its code length in bytes.
  const widthCache = new Map()
  function readWidths(font) {
    if (!widthCache.has(font)) {
      const own = readObject(font).dictionary
      const array = (source, name) => {
        const found = new RegExp(`/${name}\\s*(?:(\\d+) 0 R|\\[((?:[^[\\]]|\\[[^\\]]*\\])*)\\])`).exec(source)
        return found && (found[1] ? readObject(Number(found[1])).dictionary.trim().replace(/^\[|\]$/g, '') : found[2])
      }
      if (/\/Subtype\s*\/Type0/.test(own)) {
        const descendant = readObject(Number((/\/DescendantFonts\s*\[\s*(\d+) 0 R/.exec(own) ?? fail('a font has no glyphs'))[1])).dictionary
        const fallback = Number(/\/DW\s+([\d.]+)/.exec(descendant)?.[1] ?? 1000)
        const widths = new Map()
        // /W lists a first code and an array of widths, or a first code, a last code and one width.
        const list = (array(descendant, 'W') ?? '').match(/\[[^\]]*\]|[-+.\d]+/g) ?? []
        for (let at = 0; at < list.length;) {
          const first = Number(list[at])
          if (list[at + 1]?.startsWith('[')) {
            list[at + 1].slice(1, -1).trim().split(/\s+/).filter(Boolean).forEach((width, index) => widths.set(first + index, Number(width)))
            at += 2
          } else {
            const last = Number(list[at + 1])
            if (!(last >= first) || last - first > 0xffff) fail('a font has unexpected widths')
            for (let code = first; code <= last; code += 1) widths.set(code, Number(list[at + 2]))
            at += 3
          }
        }
        widthCache.set(font, { bytes: 2, widths: (code) => (widths.get(code) ?? fallback) / 1000 })
      } else {
        const first = Number(/\/FirstChar\s+(\d+)/.exec(own)?.[1] ?? fail('a font has no widths'))
        const widths = (array(own, 'Widths') ?? fail('a font has no widths')).trim().split(/\s+/).map(Number)
        const scale = Number(/\/FontMatrix\s*\[\s*([-+.\d]+)/.exec(own)?.[1] ?? 0.001)
        widthCache.set(font, {
          bytes: 1,
          widths: (code) => (widths[code - first] ?? fail('a font has no width for a glyph')) * Math.abs(scale)
        })
      }
    }
    return widthCache.get(font)
  }

  function readText(page) {
    const shown = new Set()
    return readItems(page).filter(({ kind }) => kind === 'text').map((item) => {
      const { font, glyphs, mcid, stream, clipped, actual, block, clip } = item
      const shape = (characters) => () => readShape(item, characters)
      const cells = (characters) => () => readCells(item, characters)
      // ActualText replaces all the glyphs inside it, so it is used once.
      if (actual) {
        const text = shown.has(actual) ? '' : actual.actual
        shown.add(actual)
        const names = glyphs.map((glyph) => `#${glyph}`)
        return { text, mcid, stream, clipped, unknown: false, block, clip, shape: shape(names), cells: cells(names) }
      }
      const map = readUnicode(font)
      // Chromium maps a glyph to U+0000 when it does not know its characters.
      const characters = glyphs.map((glyph) => map.get(parseInt(glyph, 16))).map((character) => (character === '\0' ? undefined : character))
      return {
        text: characters.map((character) => character ?? '\ufffd').join(''), mcid, stream, clipped,
        unknown: characters.includes(undefined), block, clip, shape: shape(characters.map((character) => character ?? '\ufffd')),
        cells: cells(characters.map((character) => character ?? '\ufffd'))
      }
    })
  }

  // Where each glyph that can be seen is, in points: [{ character, core, box, aligned }]. core is the corners of the
  // middle of the glyph, from its baseline to half its height, which must be inside the clip for the glyph to be
  // read. box is [left, bottom, right, top] around a little more of it, to find glyphs drawn over each other.
  // aligned is false for rotated or slanted text, whose box is larger than the glyph.
  function readShape({ matrix, size, starts, advances }, characters) {
    const [a, b, c, d] = matrix
    const aligned = (Math.abs(b) < 0.01 * Math.abs(a) && Math.abs(c) < 0.3 * Math.abs(d))
      || (Math.abs(a) < 0.01 * Math.abs(b) && Math.abs(d) < 0.3 * Math.abs(c))
    const shapes = []
    characters.forEach((character, index) => {
      const width = advances[index]
      // Spaces and marks without their own width cannot be seen or cut off on their own.
      if (/^\s+$/u.test(character) || width < 0.05 * size) return
      const left = starts[index] + 0.15 * width
      const right = starts[index] + 0.85 * width
      const corners = (bottom, top) => [apply(matrix, left, bottom), apply(matrix, right, bottom), apply(matrix, left, top), apply(matrix, right, top)]
      const outer = corners(-0.1 * size, 0.65 * size)
      const box = [Infinity, Infinity, -Infinity, -Infinity]
      for (const [x, y] of outer) {
        if (x < box[0]) box[0] = x
        if (y < box[1]) box[1] = y
        if (x > box[2]) box[2] = x
        if (y > box[3]) box[3] = y
      }
      shapes.push({ character, core: corners(0, 0.5 * size), box, aligned })
    })
    return shapes
  }

  // The space that each glyph takes up, in points: [{ character, box, start, end }], one for each glyph, spaces too.
  // box is [left, bottom, right, top], across its advance and about one line high: from below the descenders to above
  // the accents of most fonts. start is the glyph's origin on its baseline, [x, y], and end is where its advance ends.
  function readCells({ matrix, size, starts, advances }, characters) {
    return characters.map((character, index) => {
      const [left, right] = [starts[index], starts[index] + advances[index]]
      const corners = [[left, -0.25 * size], [right, -0.25 * size], [left, 0.95 * size], [right, 0.95 * size]].map(([x, y]) => apply(matrix, x, y))
      const xs = corners.map(([x]) => x)
      const ys = corners.map(([, y]) => y)
      return { character, box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)], start: apply(matrix, left, 0), end: apply(matrix, right, 0) }
    })
  }

  // Walks the structure in reading order. Each element that has its own marked content is a piece of text.
  function readStructure() {
    const root = reference(catalog, 'StructTreeRoot')
    if (root === null) return null
    const pieces = []
    const waiting = [{ number: root, type: null }]
    const visited = new Set()
    while (waiting.length) {
      const { number, type: parentType } = waiting.pop()
      if (visited.has(number)) fail('its structure refers to itself')
      visited.add(number)
      const source = readObject(number).dictionary.trim().slice(2, -2)
      const own = source.replace(/<<[^<>]*>>/g, '')
      const type = /\/S\s*\/([^\s/[\]<>()]+)/.exec(own)?.[1] ?? parentType
      const ownPage = reference(own, 'Pg')
      const kids = /\/K\s*(?:\[([^\]]*)\]|(<<[^<>]*>>|\d+ 0 R|\d+))/.exec(source)
      const parts = []
      const children = []
      for (const [, entry, child, content] of (kids?.[1] ?? kids?.[2] ?? '').matchAll(/<<([^<>]*)>>|(\d+) 0 R|(\d+)/g)) {
        if (child) children.push({ number: Number(child), type })
        else if (content || /\/MCID/.test(entry)) {
          const mcid = Number(content ?? /\/MCID\s+(\d+)/.exec(entry)[1])
          const page = pageNumbers.indexOf((entry && reference(entry, 'Pg')) ?? ownPage)
          if (page < 0) fail('some text has no page')
          parts.push([page, mcid, (entry && reference(entry, 'Stm')) ?? null])
        }
      }
      if (parts.length) pieces.push({ type, parts })
      waiting.push(...children.reverse())
    }
    return pieces
  }

  const readDictionary = (number) => readObject(number).dictionary
  return { pages, destinations, readItems, readText, readStructure, readLinkPages, index: { start, trailer, size: offsets.length }, readDictionary }
}
