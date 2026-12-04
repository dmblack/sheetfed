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
export function findMissingText(expected, { pages, readText, readStructure }) {
  const drawn = pages.map((_, page) => readText(page))
  const unreadable = drawn.flatMap((items, page) => (items.some(({ unknown }) => unknown) ? [page + 1] : []))
  if (unreadable.length) {
    return [`Some text on page ${list(unreadable)} uses a font that does not say which characters it shows, so the PDF cannot be checked for missing text`]
  }

  // Chromium links each piece of text in the document to its marked content on each page. Without the links,
  // which a PDF from another source may not have, all the text is checked in runs.
  const id = (page, mcid, stream) => `${page} ${stream} ${mcid}`
  const marked = new Map()
  drawn.forEach((items, page) => {
    for (const { text, mcid, stream } of items) {
      if (mcid !== null) marked.set(id(page, mcid, stream), (marked.get(id(page, mcid, stream)) ?? '') + text)
    }
  })
  const found = [] // { text, page, tagged, used }
  const linked = new Set()
  for (const { type, parts } of readStructure() ?? []) {
    for (const part of parts) linked.add(id(...part))
    // List numbers and bullets are added by CSS, so the document does not have them.
    if (type === 'Lbl') continue
    const text = normalize(parts.map((part) => marked.get(id(...part)) ?? '').join(''))
    if (text) found.push({ text, page: parts[0][0], tagged: true, used: false })
  }
  // Text without a link, such as text added by CSS or hidden from screen readers, is kept in runs. Text outside
  // every clip is in the page margins, where the document's own text cannot be.
  drawn.forEach((items, page) => {
    let run = ''
    const end = () => {
      const text = normalize(run)
      if (text) found.push({ text, page, tagged: false, used: false })
      run = ''
    }
    for (const { text, mcid, stream, clipped } of items) {
      if (mcid !== null && linked.has(id(page, mcid, stream))) end()
      else if (clipped) run += text
    }
    end()
  })

  const wanted = expected.map(([element, text, flags]) => ({
    where: `<${element}> "${text.replace(/\s+/g, ' ').trim().slice(0, 60)}"`,
    text: normalize(text),
    optional: flags.includes('optional'),
    image: flags.includes('image'),
    repeats: flags.includes('repeats'),
    page: null
  })).filter(({ text }) => text)

  // Most pieces match exactly.
  const byKey = new Map()
  found.forEach((item, index) => {
    const key = sortKey(item.text)
    if (!byKey.has(key)) byKey.set(key, [])
    byKey.get(key).push(index)
  })
  const next = new Map()
  const remaining = []
  for (const piece of wanted) {
    const key = sortKey(piece.text)
    const matches = byKey.get(key) ?? []
    const at = next.get(key) ?? 0
    if (at < matches.length) {
      next.set(key, at + 1)
      const item = found[matches[at]]
      item.text = ''
      item.used = true
      piece.page = item.page
    } else remaining.push(piece)
  }

  // The rest can be repeated, split differently or in a run of text without a link.
  const problems = []
  for (const piece of remaining) {
    const { text } = piece
    const repeated = found.find((item) => item.text.length > text.length && item.text.length % text.length === 0
      && item.text === text.repeat(item.text.length / text.length))
    if (repeated) {
      if (!piece.repeats) problems.push(`${piece.where} is printed ${repeated.text.length / text.length} times${near(repeated.page)}`)
      piece.page = repeated.page
      repeated.text = ''
      repeated.used = true
      continue
    }
    const containing = found.find((item) => item.text.includes(text))
    if (containing) {
      containing.text = containing.text.replace(text, '\0')
      containing.used = true
      piece.page = containing.page
    } else if (piece.optional) {
      continue
    } else if (piece.image) {
      problems.push(`${piece.where} is printed as an image, because it uses CSS filter, so it cannot be checked. Remove the filter, or add data-sheetfed-allow-hidden to it`)
    } else {
      // Text with parts printed twice still has all its characters in order, and is at most twice as long.
      const mixed = found.find((item) => item.tagged && !item.used && item.text.length > text.length
        && item.text.length <= 2 * text.length && isInside(text, item.text))
      if (mixed) {
        problems.push(`${piece.where} is printed with parts repeated, or with extra text${near(mixed.page)}`)
        mixed.text = ''
        mixed.used = true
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
  return problems
}

// Removes what hyphenation, line breaks and text-transform can change.
function normalize(text) {
  return text.normalize('NFKC').toUpperCase().toLowerCase().normalize('NFKC').replace(/[\p{White_Space}\p{Cc}\p{Cf}\p{Pd}]/gu, '')
}

const sortKey = (text) => [...text].sort().join('')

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
