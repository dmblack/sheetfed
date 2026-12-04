/**
 * Checks that the finished PDF has all the text that should be printed, and only once. Chromium can lose text
 * where pages break without any error, so this reads the text back out of the PDF.
 *
 * expected  The text that should be printed, from the content check: [element, text, flags].
 * document  The finished PDF, from readPdf.
 *
 * Returns a list of problems. It compares letters, numbers, punctuation and symbols. It ignores spaces,
 * dashes and case, because hyphenation and text-transform change them, and the order of the characters in
 * each piece of text, because Chromium draws some scripts in a different order. Text added by CSS, such as
 * list numbers, can hide the loss of identical text. This is a guard rail, not a guarantee.
 */
export function findMissingText(expected, document) {
  return matchText(expected, document).problems
}

/**
 * Compares the text like findMissingText. Also returns owners: the drawn text of each piece that must be
 * printed, so that the drawn text can be checked further: [{ where, sources: [{ page, item }] }]. item is
 * from readText.
 */
export function matchText(expected, { pages, readText, readStructure }) {
  const drawn = pages.map((_, page) => readText(page))
  const unreadable = drawn.flatMap((items, page) => (items.some(({ unknown }) => unknown) ? [page + 1] : []))
  if (unreadable.length) {
    return {
      problems: [`Some text on page ${list(unreadable)} uses a font that does not say which characters it shows, so the PDF cannot be checked for missing text`],
      owners: []
    }
  }

  // Chromium links each piece of text in the document to its marked content on each page. Without the links,
  // which a PDF from another source may not have, all the text is checked in runs.
  const id = (page, mcid, stream) => `${page} ${stream} ${mcid}`
  // Each piece of marked content, as the text objects (BT to ET) it is drawn in.
  const marked = new Map()
  const sources = new Map()
  drawn.forEach((items, page) => {
    for (const item of items) {
      const { text, mcid, stream, block } = item
      if (mcid === null) continue
      if (!sources.has(id(page, mcid, stream))) sources.set(id(page, mcid, stream), [])
      sources.get(id(page, mcid, stream)).push({ page, item })
      const blocks = marked.get(id(page, mcid, stream)) ?? []
      if (blocks.at(-1)?.block === block) blocks.at(-1).text += text
      else blocks.push({ block, text })
      marked.set(id(page, mcid, stream), blocks)
    }
  })
  const marks = new Set(EMPHASIS)
  for (const [, , flags] of expected) {
    for (const flag of flags) if (flag.startsWith('marks:')) for (const character of normalize(flag.slice(6))) marks.add(character)
  }
  const found = [] // { text, plain, page, tagged, used }
  const linked = new Set()
  for (const { type, parts } of readStructure() ?? []) {
    for (const part of parts) linked.add(id(...part))
    // List numbers and bullets are added by CSS, so the document does not have them.
    if (type === 'Lbl') continue
    const blocks = parts.flatMap((part) => marked.get(id(...part)) ?? []).map(({ text }) => normalize(text)).filter(Boolean)
    if (blocks.length) {
      found.push({
        text: blocks.join(''), blocks, plain: new Map(), page: parts[0][0], tagged: true, used: false,
        sources: parts.flatMap((part) => sources.get(id(...part)) ?? []), where: null
      })
    }
  }
  // Chromium draws each shadow or stroke as a copy of the text object next to it, and emphasis marks as text
  // objects of their own. For text that has them, plain(item, copies) leaves them out. Text whose lines are the
  // same has runs of identical text objects, so each run keeps one object for each copies + 1.
  function plain(item, copies) {
    if (!item.blocks) return item.text
    if (!item.plain.has(copies)) {
      const kept = []
      for (let at = 0; at < item.blocks.length;) {
        let end = at + 1
        while (item.blocks[end] === item.blocks[at]) end += 1
        if (![...item.blocks[at]].every((character) => marks.has(character))) {
          kept.push(...item.blocks.slice(at, at + Math.ceil((end - at) / (copies + 1))))
        }
        at = end
      }
      item.plain.set(copies, kept.join(''))
    }
    return item.plain.get(copies)
  }
  // Text without a link, such as text added by CSS or hidden from screen readers, is kept in runs. Text outside
  // every clip is in the page margins, where the document's own text cannot be.
  drawn.forEach((items, page) => {
    let run = ''
    let runSources = []
    const end = () => {
      const text = normalize(run)
      if (text) found.push({ text, page, tagged: false, used: false, sources: runSources, where: null })
      run = ''
      runSources = []
    }
    for (const item of items) {
      const { text, mcid, stream, clipped } = item
      if (mcid !== null && linked.has(id(page, mcid, stream))) end()
      else if (clipped) {
        run += text
        runSources.push({ page, item })
      }
    }
    end()
  })

  const wanted = expected.map(([element, text, flags]) => ({
    where: `<${element}> "${text.replace(/\s+/g, ' ').trim().slice(0, 60)}"`,
    text: normalize(text),
    optional: flags.includes('optional'),
    image: flags.includes('image'),
    repeats: flags.includes('repeats'),
    effects: flags.includes('effects'),
    copies: Number(flags.find((flag) => flag.startsWith('copies:'))?.slice(7) ?? 0),
    page: null
  })).filter(({ text }) => text)

  // Most pieces match exactly. Text with shadows, strokes or emphasis marks matches without them.
  const byKey = index((item) => item.text)
  const byPlain = new Map()
  for (const { effects, copies } of wanted) {
    if (effects && !byPlain.has(copies)) byPlain.set(copies, index((item) => (plain(item, copies) === item.text ? null : plain(item, copies))))
  }
  function index(read) {
    const map = new Map()
    found.forEach((item, at) => {
      const text = read(item)
      if (text === null) return
      const key = sortKey(text)
      if (!map.has(key)) map.set(key, { list: [], next: 0 })
      map.get(key).list.push(at)
    })
    return map
  }
  function take(map, key) {
    const entry = map.get(key)
    while (entry && entry.next < entry.list.length) {
      const item = found[entry.list[entry.next++]]
      if (!item.used) return item
    }
    return null
  }
  const remaining = []
  for (const piece of wanted) {
    const key = sortKey(piece.text)
    const item = (piece.effects ? take(byPlain.get(piece.copies), key) : null) ?? take(byKey, key)
    if (item) {
      item.text = ''
      item.used = true
      piece.page = item.page
      own(item, piece)
    } else remaining.push(piece)
  }

  // The rest can be repeated, split differently or in a run of text without a link.
  const problems = []
  for (const piece of remaining) {
    const { text } = piece
    const withEffects = piece.effects && found.find((item) => !item.used && plain(item, piece.copies) !== item.text
      && plain(item, piece.copies).includes(text))
    if (withEffects) {
      withEffects.text = plain(withEffects, piece.copies).replace(text, '\0')
      withEffects.used = true
      piece.page = withEffects.page
      own(withEffects, piece)
      continue
    }
    const repeated = found.find((item) => item.text.length > text.length && item.text.length % text.length === 0
      && item.text === text.repeat(item.text.length / text.length))
    if (repeated) {
      if (!piece.repeats) problems.push(`${piece.where} is printed ${repeated.text.length / text.length} times${near(repeated.page)}`)
      piece.page = repeated.page
      repeated.text = ''
      repeated.used = true
      own(repeated, piece)
      continue
    }
    const containing = found.find((item) => item.text.includes(text))
    if (containing) {
      containing.text = containing.text.replace(text, '\0')
      containing.used = true
      piece.page = containing.page
      own(containing, piece)
    } else if (piece.optional) {
      continue
    } else if (piece.image) {
      problems.push(`${piece.where} is printed as an image, because it uses a CSS filter or reflection, so it cannot be checked. Remove the filter or reflection, or add data-sheetfed-allow-hidden to it`)
    } else {
      // Text with parts printed twice still has all its characters in order, and is at most twice as long.
      const mixed = found.find((item) => item.tagged && !item.used && item.text.length > text.length
        && item.text.length <= 2 * text.length && isInside(text, item.text))
      if (mixed) {
        problems.push(`${piece.where} is printed with parts repeated, or with extra text${near(mixed.page)}`)
        mixed.text = ''
        mixed.used = true
        own(mixed, piece)
        continue
      }
      const before = wanted.slice(0, wanted.indexOf(piece)).findLast(({ page }) => page !== null)
      problems.push(`${piece.where} is missing${before ? `. It should be on or after page ${before.page + 1}` : ''}`)
    }
  }
  // Linked text that is only partly the document's could have part of it printed twice.
  for (const item of found) {
    const extra = item.text.replaceAll('\0', '')
    if (item.tagged && item.used && extra) problems.push(`Text on page ${item.page + 1} is printed more than once, or with extra text: "${extra.slice(0, 40)}"`)
  }
  const owners = found.filter(({ where }) => where).map(({ where, sources }) => ({ where, sources }))
  return { problems, owners }
}

// Text that must be printed is checked further. Text that may be hidden is not.
function own(item, piece) {
  if (!piece.optional) item.where ??= piece.where
}

// Removes what hyphenation, line breaks and text-transform can change.
function normalize(text) {
  return text.normalize('NFKC').toUpperCase().toLowerCase().normalize('NFKC').replace(/[\p{White_Space}\p{Cc}\p{Cf}\p{Pd}]/gu, '')
}

const sortKey = (text) => [...text].sort().join('')

// The marks that text-emphasis-style draws, after normalize.
const EMPHASIS = normalize('•◦●○◉◎▲△﹅﹆')

// Whether every character of text is in other, in the same order.
function isInside(text, other) {
  let at = 0
  for (const character of other) if (character === text[at]) at += 1
  return at >= text.length
}

function list(numbers) {
  return numbers.slice(0, 10).join(', ') + (numbers.length > 10 ? ', ...' : '')
}

const near = (page) => ` (starting on page ${page + 1})`
