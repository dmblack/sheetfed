import { JobError } from './job.js'
import { readPdf } from './pdf.js'

const ATTEMPTS = 10
const POINTS = 72 / 96
const GAP = 4 // CSS pixels between the text and the footnotes.

/**
 * Adds page numbers to links with data-sheetfed-page, and puts text with data-sheetfed-footnote at the
 * bottom of the page that refers to it. Chromium only knows the pages after printing, so this prints
 * until nothing moves, then checks the result in the PDF. It refuses the job if any check fails.
 *
 * print       Prints the document and returns the PDF.
 * readKinds   Returns the sizes and margins of each kind of page. Only used for footnotes.
 * checkPage   Checks the final document for content that could be lost.
 * setWidth    Lays out the document for print at a width, or returns to normal if it is null.
 * changesPageCounter  Whether the CSS changes the page counter, which the page numbers must match.
 */
export async function addReferences({ print, evaluate, readKinds, checkPage, setWidth, changesPageCounter }) {
  const run = (code, input) => evaluate(`(${code})(${JSON.stringify(input ?? null)})`)
  const { links, notes, problems } = await run(setUp)
  if (links.length && changesPageCounter) problems.push('data-sheetfed-page cannot be used with CSS that changes the page counter')
  if (problems.length) throw new JobError(`Some page numbers or footnotes are not valid:\n  ${problems.slice(0, 10).join('\n  ')}`)
  if (!links.length && !notes) {
    await checkPage()
    return print()
  }

  const noteIds = Array.from({ length: notes }, (_, index) => index + 1)
  const findPage = (document, id, what) => document.destinations.get(id)
    ?? refuse(`${what} is not printed, so its page cannot be found`)
  // Do not use the target or area of a reference's link. Chromium can record either in the wrong place.
  const findNotePage = (linkPages, target, what) => {
    const found = linkPages.get(target) ?? refuse(`${what} is not printed, so its page cannot be found`)
    if (found.length > 1) refuse(`${what} could be on page ${found.map((page) => page + 1).join(' or ')}`)
    return found[0]
  }
  let numbers = links.map(() => 0)
  let space = 0
  let layout
  for (let attempt = 1; ; attempt += 1) {
    if (attempt > ATTEMPTS) refuse('The page numbers or footnotes kept moving to different pages')
    const document = readPdf(await print())
    const found = links.map((id) => findPage(document, id, `"#${id}"`) + 1)
    const groups = new Map()
    const linkPages = notes ? document.readLinkPages() : new Map()
    for (const note of noteIds) {
      const page = findNotePage(linkPages, `sheetfed-note-${note}`, `Footnote ${note}`)
      groups.set(page, [...(groups.get(page) ?? []), note])
    }
    let needed = 0
    let heights = []
    let pages = []
    if (notes) {
      pages = matchPages(document.pages, await readKinds())
      const width = Math.floor(Math.min(...pages.map((page) => page.contentWidth)))
      await setWidth(width)
      heights = await run(groupNotes, { groups: [...groups.values()], width })
      await setWidth(null)
      needed = Math.ceil(Math.max(...heights)) + GAP
      if (needed > Math.min(...pages.map((page) => page.contentHeight)) / 2) refuse('The footnotes on a page need more than half of it')
    }
    if (needed <= space && found.every((number, index) => number === numbers[index])) {
      layout = { document, groups, heights, pages }
      break
    }
    numbers = found
    space = Math.max(space, needed)
    await run(update, { numbers, space })
  }

  const { document: hidden, groups, heights, pages } = layout
  const bands = pages.map(({ bottomInset }) => ({
    from: bottomInset * POINTS, to: (bottomInset + space) * POINTS
  }))
  // Ignores small differences, because Chromium rounds page sizes.
  const isInBand = (page) => ({ bottom, top }) => top > bands[page].from + 1.5 && bottom < bands[page].to - 1.5
  for (const page of groups.keys()) {
    if (hidden.readItems(page).some(isInBand(page))) {
      refuse(`Text or an image on page ${page + 1} would be behind its footnotes. Content that cannot be split across pages `
        + 'must fit above them. Floats must be inside a block that contains them, such as one with display: flow-root')
    }
  }

  // Check the notes as ordinary content, then move each group to the bottom of its page.
  await run(showNotes, null)
  await checkPage()
  const tops = []
  let start = 0
  const positions = new Map()
  for (const [page, { contentHeight }] of pages.entries()) {
    positions.set(page, start)
    start += Math.ceil(contentHeight) // Chromium rounds the height of each page up to a whole pixel.
  }
  ;[...groups.keys()].forEach((page, index) => {
    tops.push(positions.get(page) + Math.floor(pages[page].contentHeight) - heights[index] - 1)
  })
  await run(showNotes, tops)
  const pdf = await print()
  const final = readPdf(pdf)

  const moved = 'The page numbers or footnotes moved when the final version was printed'
  if (final.pages.length !== hidden.pages.length) refuse(moved)
  links.forEach((id, index) => { if (findPage(final, id, `"#${id}"`) + 1 !== numbers[index]) refuse(moved) })
  const finalLinks = notes ? final.readLinkPages() : new Map()
  for (const [page, ids] of groups) {
    for (const id of ids) {
      // The number in the text links to the note, and the number in the note links back to the text.
      const onPage = (target) => finalLinks.get(target)?.join() === String(page)
      if (!onPage(`sheetfed-note-${id}`) || !onPage(`sheetfed-note-ref-${id}`)) {
        refuse(`Footnote ${id} is not on the same page as its reference`)
      }
    }
  }
  if (notes) {
    final.pages.forEach((_, page) => {
      const before = hidden.readItems(page)
      const after = final.readItems(page)
      const outside = (items) => items.filter((item) => !groups.has(page) || !isInBand(page)(item)).length
      if (outside(before) !== outside(after)) refuse(`Footnotes are not in the right place on page ${page + 1}`)
      if (groups.has(page) && !after.some(isInBand(page))) refuse(`The footnotes are missing from page ${page + 1}`)
    })
  }
  return pdf
}

function refuse(reason) {
  throw new JobError(`${reason}.`)
}

// Works out the margins of each printed page from its size and whether it is first, left or right.
function matchPages(printed, { kinds, rtl }) {
  return printed.map(({ width, height }, index) => {
    const side = (index % 2 === 0) === !rtl ? 'right' : 'left'
    const context = index === 0 ? `first ${side}` : side
    const matching = kinds.filter((kind) => kind.context === context
      && Math.abs(kind.width * POINTS - width) < 1 && Math.abs(kind.height * POINTS - height) < 1)
    const [first] = matching
    if (!first) refuse(`The margins of page ${index + 1} could not be found, so footnotes cannot be added`)
    if (matching.some((kind) => ['bottomInset', 'contentHeight'].some((key) => Math.abs(kind[key] - first[key]) > 0.1))) {
      refuse(`Named pages that are the same size must have the same top and bottom margins to use footnotes (page ${index + 1})`)
    }
    return { ...first, contentWidth: Math.min(...matching.map((kind) => kind.contentWidth)) }
  })
}

// The functions below run in the page.

function setUp() {
  const problems = []
  const roots = [document]
  for (const root of roots) {
    for (const element of root.querySelectorAll('*')) if (element.shadowRoot) roots.push(element.shadowRoot)
  }
  const find = (selector) => roots.flatMap((root) => [...root.querySelectorAll(selector)])
  const describe = (element) => `<${element.localName}> "${element.textContent.replace(/\s+/g, ' ').trim().slice(0, 40)}"`
  const pageLinks = find('[data-sheetfed-page]')
  const noteTexts = find('[data-sheetfed-footnote]')
  if (!pageLinks.length && !noteTexts.length) return { links: [], notes: 0, problems }

  for (const element of [...pageLinks, ...noteTexts]) {
    if (element.getRootNode() !== document) problems.push(`${describe(element)} is in shadow DOM, where page numbers and footnotes are not supported`)
  }
  if (document.querySelector('[id^="sheetfed-note"]')) problems.push('IDs that start with "sheetfed-note" are reserved')
  // Uses the first block with content, because an empty start can be on the page before. Blocks are used
  // because inline text can extend above the top of its page.
  function findStart(target, id) {
    if (!target.checkVisibility()) {
      problems.push(`"#${id}" is not printed, so its page cannot be found`)
      return id
    }
    const walker = document.createTreeWalker(target, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT)
    for (let node = walker.currentNode; node; node = walker.nextNode()) {
      const isText = node.nodeType === Node.TEXT_NODE
      let block = isText ? node.parentElement : node
      if (!(isText ? node.data.trim() : node.matches('img, svg, canvas'))) continue
      if (block.matches('script, style, template') || !block.checkVisibility()) continue
      while (block !== target && /^(inline|contents)/.test(getComputedStyle(block).display)) block = block.parentElement
      if (/^(inline|contents)/.test(getComputedStyle(block).display) && !block.matches('img, svg, canvas')) break
      block.id ||= `sheetfed-start-${pageLinks.length}-${document.querySelectorAll('[id^="sheetfed-start-"]').length}`
      return block.id
    }
    problems.push(`"#${id}" must be a block with text or an image, such as a heading`)
    return id
  }
  const links = pageLinks.map((link) => {
    const href = link.getAttribute('href') ?? ''
    let id = ''
    try { id = decodeURIComponent(href.slice(1)) } catch { /* Reported below. */ }
    if (link.localName !== 'a' || !href.startsWith('#') || !id) problems.push(`${describe(link)} needs a link to an ID in this document, such as href="#intro"`)
    else if (!document.getElementById(id)) problems.push(`There is no element with the ID "${id}"`)
    else return findStart(document.getElementById(id), id)
    return id
  })
  for (const note of noteTexts) {
    if (!note.textContent.trim()) problems.push('A footnote is empty')
    if (note.querySelector('[data-sheetfed-footnote], [data-sheetfed-page]')) problems.push(`${describe(note)} cannot contain another footnote or a page number`)
    if (note.closest('thead, tfoot')) problems.push(`${describe(note)} is in a table header or footer, which could be repeated`)
    if (note.closest('a')) problems.push(`${describe(note)} is inside a link`)
  }
  if (noteTexts.length) {
    const html = getComputedStyle(document.documentElement)
    const body = getComputedStyle(document.body)
    const moved = (style) => style.position !== 'static' || style.transform !== 'none' || style.contain !== 'none'
      || style.display !== 'block' || style.columnCount !== 'auto' || style.columnWidth !== 'auto'
    if (moved(html) || moved(body)) problems.push('<html> and <body> must be normal blocks to use footnotes')
    if ([html, body].some((style) => ['paddingTop', 'borderTopWidth', 'borderBottomWidth'].some((name) => parseFloat(style[name])))
      || parseFloat(html.paddingBottom) || parseFloat(html.marginTop) || parseFloat(html.marginBottom)) {
      problems.push('To use footnotes, <html> and <body> must not have top padding or a top or bottom border. <html> must not have bottom padding or vertical margins. Use page margins instead')
    }
  }
  if (problems.length) return { links, notes: noteTexts.length, problems: [...new Set(problems)] }

  // These defaults have no specificity, so the document's own CSS can change them.
  const style = document.createElement('style')
  style.textContent = `:where(.sheetfed-note-ref) { vertical-align: super; font-size: 0.75em; line-height: normal; text-decoration: none }
    :where(.sheetfed-notes) { border-top: 1px solid; padding-top: 4px; font-size: 0.85em; text-align: start }
    :where(.sheetfed-note) { margin: 0 }`
  document.head.prepend(style)
  const reserve = document.head.appendChild(document.createElement('style'))
  reserve.id = 'sheetfed-notes-space'
  reserve.dataset.padding = getComputedStyle(document.body).paddingBottom

  // Chromium only records the page of a link's target. Hidden links count, and do not change the layout.
  const targets = document.body.appendChild(Object.assign(document.createElement('div'), { id: 'sheetfed-targets', hidden: true }))
  targets.style.setProperty('display', 'none', 'important')
  const addTarget = (id) => { targets.append(Object.assign(document.createElement('a'), { href: `#${encodeURIComponent(id)}` })) }
  links.forEach(addTarget)
  const container = document.body.appendChild(Object.assign(document.createElement('div'), { id: 'sheetfed-all-notes' }))
  container.style.setProperty('display', 'none', 'important')
  noteTexts.forEach((source, index) => {
    const number = String(index + 1)
    const ref = Object.assign(document.createElement('a'), {
      id: `sheetfed-note-ref-${number}`, href: `#sheetfed-note-${number}`, className: 'sheetfed-note-ref', textContent: number
    })
    ref.setAttribute('role', 'doc-noteref')
    const note = Object.assign(document.createElement('div'), { id: `sheetfed-note-${number}`, className: 'sheetfed-note' })
    note.setAttribute('role', 'doc-footnote')
    const back = Object.assign(document.createElement('a'), {
      href: `#sheetfed-note-ref-${number}`, className: 'sheetfed-note-ref', textContent: number
    })
    note.append(back, ' ', ...source.childNodes)
    source.replaceWith(ref)
    container.append(note)
    addTarget(ref.id)
    addTarget(note.id)
  })
  return { links, notes: noteTexts.length, problems }
}

function update({ numbers, space }) {
  document.querySelectorAll('[data-sheetfed-page]').forEach((link, index) => { link.textContent = String(numbers[index]) })
  const style = document.getElementById('sheetfed-notes-space')
  if (space) {
    style.textContent = `body { box-decoration-break: clone !important; -webkit-box-decoration-break: clone !important;
      padding-bottom: calc(${style.dataset.padding} + ${space}px) !important }`
  }
}

// Groups the notes by page and returns the height of each group.
function groupNotes({ groups, width }) {
  const container = document.getElementById('sheetfed-all-notes')
  const notes = new Map([...container.querySelectorAll('.sheetfed-note')].map((note) => [note.id, note]))
  container.replaceChildren(...groups.map((ids) => {
    const group = Object.assign(document.createElement('div'), { className: 'sheetfed-notes' })
    group.append(...ids.map((id) => notes.get(`sheetfed-note-${id}`)))
    for (const [name, value] of [['display', 'flow-root'], ['box-sizing', 'border-box'], ['width', `${width}px`], ['margin', '0']]) {
      group.style.setProperty(name, value, 'important')
    }
    return group
  }))
  container.style.cssText = 'display: block !important; position: absolute !important; visibility: hidden !important; top: 0; left: 0'
  const heights = [...container.children].map((group) => group.getBoundingClientRect().height)
  container.style.cssText = 'display: none !important'
  return heights
}

// Shows the notes at the end of the document, or at the given distances from its start.
function showNotes(tops) {
  const container = document.getElementById('sheetfed-all-notes')
  const groups = [...container.children]
  if (!tops) {
    container.style.cssText = groups.length ? 'display: block !important' : 'display: none !important'
    return
  }
  if (!groups.length) return
  container.style.cssText = `display: block !important; position: absolute !important; top: 0 !important; left: 0 !important;
    margin: 0 !important; padding: 0 !important; border: 0 !important`
  groups.forEach((group, index) => {
    group.style.setProperty('position', 'absolute', 'important')
    group.style.setProperty('left', '0', 'important')
    group.style.setProperty('top', `${tops[index]}px`, 'important')
  })
}
