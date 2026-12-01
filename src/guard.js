/**
 * Looks for content that could be lost, covered or overlapped on the page. It lays out the document
 * at the width of each kind of page and measures it. This is a guard rail, not a guarantee.
 *
 * Returns a list of problems. Add data-sheetfed-allow-hidden to an element to skip it and its contents.
 */
export async function findLostContent(page, evaluate) {
  await page('Emulation.setEmulatedMedia', { media: 'print' })
  await page('Emulation.setScrollbarsHidden', { hidden: true })
  const problems = new Set()
  try {
    for (const { name, width, height } of await evaluate(`(${readPages})()`)) {
      const size = { width: Math.floor(width), height: Math.floor(height) }
      await page('Emulation.setDeviceMetricsOverride', { ...size, deviceScaleFactor: 1, mobile: false })
      for (const problem of await evaluate(`(${measure})(${JSON.stringify({ name, ...size })})`)) problems.add(problem)
    }
  } finally {
    await page('Emulation.clearDeviceMetricsOverride')
    await page('Emulation.setScrollbarsHidden', { hidden: false })
    await page('Emulation.setEmulatedMedia', { media: '' })
  }
  return [...problems]
}

// Runs in the page. Returns the content size, in CSS pixels, of each kind of page the document uses.
function readPages() {
  const MM = 96 / 25.4
  const SIZES = {
    a3: [297, 420], a4: [210, 297], a5: [148, 210], b4: [250, 353], b5: [176, 250],
    'jis-b4': [257, 364], 'jis-b5': [182, 257], letter: [215.9, 279.4], legal: [215.9, 355.6], ledger: [279.4, 431.8]
  }
  const probe = document.body.appendChild(document.createElement('div'))
  const toPixels = (value, whole) => {
    probe.style.cssText = `all: initial; position: absolute; visibility: hidden; width: ${value}`
    if (!probe.style.width) throw new Error(`Cannot check the page size or margin "${value}".`)
    return value.endsWith('%') ? (parseFloat(value) / 100) * whole : probe.getBoundingClientRect().width
  }

  const rules = []
  const collect = (list) => {
    for (const rule of list) {
      if (rule instanceof CSSPageRule) rules.push(rule)
      else if (rule instanceof CSSImportRule) rule.styleSheet && collect(rule.styleSheet.cssRules)
      else if (rule instanceof CSSMediaRule) matchMedia(rule.conditionText).matches && collect(rule.cssRules)
      else if (rule.cssRules && !(rule instanceof CSSStyleRule)) collect(rule.cssRules)
    }
  }
  for (const sheet of [...document.styleSheets, ...document.adoptedStyleSheets]) {
    if (!sheet.disabled && matchMedia(sheet.media.mediaText || 'all').matches) collect(sheet.cssRules)
  }

  function measurePage(matching) {
    // More specific selectors win, then later rules. !important comes first.
    const read = (property, initial) => {
      let best = { value: initial, rank: -1 }
      matching.forEach(({ selector, style }, order) => {
        const value = style.getPropertyValue(property)
        const specific = (/^[^:]/.test(selector) ? 2 : 0) + (selector.includes(':') ? 1 : 0)
        const rank = (style.getPropertyPriority(property) ? 1e9 : 0) + specific * 1e6 + order
        if (value && rank > best.rank) best = { value, rank }
      })
      return best.value
    }
    const words = read('size', 'auto').toLowerCase().split(/\s+/)
    const named = words.find((item) => SIZES[item])
    const lengths = words.filter((item) => /^[\d.]/.test(item) || item.includes('('))
    let [width, height] = named ? SIZES[named].map((mm) => mm * MM) : [816, 1056] // Chromium's default is Letter.
    if (lengths.length) [width, height = width] = lengths.map((item) => toPixels(item, 0))
    if (words.includes('landscape') && width < height) [width, height] = [height, width]
    if (words.includes('portrait') && width > height) [width, height] = [height, width]

    const space = (side, whole) => {
      const margin = read(`margin-${side}`, '1cm')
      const border = read(`border-${side}-style`, 'none') === 'none' ? '0px' : read(`border-${side}-width`, '3px')
      const widths = { thin: '1px', medium: '3px', thick: '5px' }
      return [margin === 'auto' ? '0px' : margin, read(`padding-${side}`, '0px'), widths[border] ?? border]
        .reduce((total, value) => total + toPixels(value, whole), 0)
    }
    return {
      width: width - space('left', width) - space('right', width),
      height: height - space('top', height) - space('bottom', height)
    }
  }

  const all = [...document.querySelectorAll('body, body *')]
  const names = new Set(['', ...all.map((element) => getComputedStyle(element).page).filter((name) => name !== 'auto')])
  const pages = [...names].map((name) => {
    const matching = rules.map(({ selectorText, style }) => ({ selector: selectorText.trim(), style }))
      .filter(({ selector }) => ['', name].includes(selector.split(':')[0]))
    const usual = matching.filter(({ selector }) => !selector.includes(':'))
    // Content could land on a :first, :left or :right page, so use the narrowest.
    const special = matching.filter(({ selector }) => selector.includes(':')).map((rule) => measurePage([...usual, rule]))
    const narrowest = [measurePage(usual), ...special].reduce((a, b) => (b.width < a.width ? b : a))
    return { name, ...narrowest }
  })
  probe.remove()
  const tooSmall = pages.find(({ width, height }) => !(width >= 1 && height >= 1))
  if (tooSmall) throw new Error('The page margins leave no room for content.')
  return pages
}

// Runs in the page, at the content width of one kind of page.
function measure({ name: pageName, width: pageWidth, height: pageHeight }) {
  const ALLOW = 'data-sheetfed-allow-hidden'
  const TOLERANCE = 1.5
  const REPLACED = 'img, svg, canvas, video, iframe, object, embed, textarea, input, select'
  const problems = []
  const report = (element, what, text = element.textContent) => {
    const words = (text ?? '').replace(/\s+/g, ' ').trim()
    problems.push(`<${element.localName}>${words ? ` "${words.slice(0, 60)}"` : ''} ${what}`)
  }
  if (innerWidth !== pageWidth) throw new Error(`The layout check used the wrong width: ${innerWidth}, not ${pageWidth}.`)

  // Make every element visible to elementsFromPoint, and scroll without animation.
  const helper = document.head.appendChild(document.createElement('style'))
  helper.textContent = '* { pointer-events: auto !important } html { scroll-behavior: auto !important }'
  scrollTo(0, 0)

  const parentOf = (node) => node.assignedSlot ?? node.parentElement ?? node.getRootNode().host ?? null
  const closest = (element, matches) => {
    for (let item = element; item; item = parentOf(item)) if (matches(item)) return item
    return null
  }
  const isAllowed = (element) => closest(element, (item) => item.hasAttribute(ALLOW))
  const isShown = (element) => element.checkVisibility({ opacityProperty: true, visibilityProperty: true })
  const usedPages = new Map([[null, '']])
  function usedPage(element) {
    if (!usedPages.has(element)) {
      const { page } = getComputedStyle(element)
      usedPages.set(element, page === 'auto' ? usedPage(parentOf(element)) : page)
    }
    return usedPages.get(element)
  }

  // The part of the page where an element's contents can be seen, in document coordinates.
  const areas = new Map()
  function visibleArea(element) {
    if (!element || element === document.documentElement) {
      return { left: 0, top: 0, right: pageWidth, bottom: Infinity, by: null }
    }
    if (areas.has(element)) return areas.get(element)
    const style = getComputedStyle(element)
    const container = style.position === 'absolute' ? element.offsetParent : parentOf(element)
    const area = { ...visibleArea(container) }
    const transform = style.transform === 'none' ? null : new DOMMatrix(style.transform)
    if (transform && (Math.abs(transform.b) > 0.01 || Math.abs(transform.c) > 0.01)) area.rotated = true
    // The browser applies the body's overflow to the whole page unless html sets its own.
    const usesPageOverflow = element === document.body && getComputedStyle(document.documentElement).overflow === 'visible'
    const clips = !usesPageOverflow && style.display !== 'inline' && style.display !== 'contents'
    const paint = /paint|strict|content/.test(style.contain)
    const box = element.getBoundingClientRect()
    const inner = {
      left: box.left + scrollX + element.clientLeft, top: box.top + scrollY + element.clientTop
    }
    inner.right = inner.left + element.clientWidth
    inner.bottom = inner.top + element.clientHeight
    const clipsX = clips && !(element instanceof SVGElement) && (style.overflowX !== 'visible' || paint)
    const clipsY = clips && !(element instanceof SVGElement) && (style.overflowY !== 'visible' || paint)
    if (clipsX && clipsY && box.width <= 2 && box.height <= 2) area.screenReaderOnly = true
    if (clipsX && (inner.left > area.left || inner.right < area.right)) {
      Object.assign(area, { left: Math.max(area.left, inner.left), right: Math.min(area.right, inner.right), by: element })
    }
    if (clipsY && (inner.top > area.top || inner.bottom < area.bottom)) {
      Object.assign(area, { top: Math.max(area.top, inner.top), bottom: Math.min(area.bottom, inner.bottom), by: element })
    }
    if (Number(style.zIndex) < 0 && style.position !== 'static') area.behind = true
    if (style.clipPath !== 'none' || style.maskImage !== 'none') area.shaped = element
    areas.set(element, area)
    return area
  }

  const toPage = (rect) => ({
    left: rect.left + scrollX, right: rect.right + scrollX, top: rect.top + scrollY, bottom: rect.bottom + scrollY
  })
  const isCut = (rect, area) => rect.left < area.left - TOLERANCE || rect.right > area.right + TOLERANCE
    || rect.top < area.top - TOLERANCE || rect.bottom > area.bottom + TOLERANCE
  const describeCut = (rect, area) => {
    if (rect.left < -TOLERANCE || rect.right > pageWidth + TOLERANCE) return 'is too wide for the page, or is off its edge'
    if (rect.top < -TOLERANCE) return 'is above the top of the page'
    return `is cut off by <${area.by?.localName}>`
  }

  function paints(element, style = getComputedStyle(element)) {
    if (element.matches('img, canvas, video, iframe, object, embed')) return true
    return paintsStyle(style)
  }
  function paintsStyle(style) {
    const alpha = /^rgba\(.*,\s*([\d.]+)\)$|\/\s*([\d.]+)\)$/.exec(style.backgroundColor)
    const solid = Number(alpha?.[1] ?? alpha?.[2] ?? 1) * Number(style.opacity) > 0.5
    return solid || style.backgroundImage !== 'none'
  }

  // Painted boxes, grouped by height so that only nearby boxes are compared with each line.
  const BAND = 200
  const bands = new Map()
  function addBox(box) {
    for (let band = Math.floor(box.top / BAND); band <= Math.floor(box.bottom / BAND); band += 1) {
      if (!bands.has(band)) bands.set(band, [])
      bands.get(band).push(box)
    }
  }
  function collectBoxes(element, style) {
    if (!isShown(element) || isAllowed(element) || style.position === 'sticky') return
    const rect = toPage(element.getBoundingClientRect())
    if (rect.right > rect.left && rect.bottom > rect.top && paints(element, style)) addBox({ ...rect, element })
    for (const name of ['::before', '::after']) {
      const pseudo = getComputedStyle(element, name)
      if (pseudo.content === 'none' || !['absolute', 'fixed'].includes(pseudo.position)) continue
      if (Number(pseudo.zIndex) < 0 || !paintsStyle(pseudo)) continue
      const container = style.position === 'static' ? element.offsetParent ?? document.body : element
      const origin = toPage(container.getBoundingClientRect())
      const left = origin.left + container.clientLeft + (parseFloat(pseudo.left) || 0)
      const top = origin.top + container.clientTop + (parseFloat(pseudo.top) || 0)
      const size = (a, b, value) => (pseudo.boxSizing === 'border-box' ? 0 : parseFloat(pseudo[a]) + parseFloat(pseudo[b])) + parseFloat(value)
      const right = left + size('paddingLeft', 'paddingRight', pseudo.width)
      const bottom = top + size('paddingTop', 'paddingBottom', pseudo.height)
      if (right > left && bottom > top) addBox({ left, top, right, bottom, element, pseudo: name })
    }
  }

  // Finds what covers a line. Checks three points, and asks the browser only when a painted box is there.
  function findCover({ owner, behind, ...rect }) {
    const y = (rect.top + rect.bottom) / 2
    const inset = Math.min(2, (rect.right - rect.left) / 4)
    for (const x of [rect.left + inset, (rect.left + rect.right) / 2, rect.right - inset]) {
      const boxes = (bands.get(Math.floor(y / BAND)) ?? []).filter((box) =>
        x >= box.left && x <= box.right && y >= box.top && y <= box.bottom
        && (box.pseudo || behind || !box.element.contains(owner)))
      if (!boxes.some((box) => box.element !== owner || box.pseudo)) continue
      // elementsFromPoint cannot separate an element from its own ::before or ::after.
      const own = boxes.find((box) => box.pseudo && box.element === owner)
      if (own) return `${owner.localName}${own.pseudo}`
      if (y < scrollY || y >= scrollY + innerHeight) scrollTo(0, Math.max(0, y - innerHeight / 4))
      const stack = owner.getRootNode().elementsFromPoint(x - scrollX, y - scrollY)
      const above = stack.slice(0, Math.max(0, stack.indexOf(owner)))
      const cover = boxes.find((box) => above.includes(box.element))
      if (cover) return `${cover.element.localName}${cover.pseudo ?? ''}`
    }
    return null
  }

  const lines = []
  function checkText(text) {
    const owner = text.parentElement ?? text.getRootNode().host
    if (!text.data.trim() || !owner || owner.matches('script, style, noscript, template, title, textarea, option')) return
    if (isAllowed(owner) || usedPage(owner) !== pageName) return

    const details = closest(owner, (item) => item.localName === 'details' && !item.open
      && !closest(owner, (inner) => inner.localName === 'summary' && inner.parentElement === item))
    if (details) {
      if (isShown(details)) report(details, 'is closed, so its contents would not be printed', text.data)
      return
    }
    if (!isShown(owner)) return
    const area = visibleArea(owner)
    if (area.screenReaderOnly) return
    if (area.shaped) return report(area.shaped, 'uses clip-path or a mask, so its text cannot be checked', text.data)

    const range = document.createRange()
    range.selectNodeContents(text)
    let rects = [...range.getClientRects()].map(toPage)
    if (rects.some((rect) => isCut(rect, area))) {
      // Spaces at the end of a line can extend past the edge, so check each word.
      rects = []
      for (const word of text.data.matchAll(/\S+/g)) {
        range.setStart(text, word.index)
        range.setEnd(text, word.index + word[0].length)
        const found = [...range.getClientRects()].map(toPage)
        const cut = found.find((rect) => isCut(rect, area))
        if (cut) return report(owner, describeCut(cut, area), text.data.slice(word.index))
        rects.push(...found)
      }
    }
    for (const rect of rects.filter((item) => item.right > item.left && item.bottom > item.top)) {
      lines.push({ ...rect, owner, text, behind: area.behind, rotated: area.rotated || owner instanceof SVGElement })
    }
  }

  // Text added by ::before or ::after cannot be measured directly, so measure the block around it.
  function checkAddedText(element) {
    if (!isShown(element) || isAllowed(element) || usedPage(element) !== pageName) return
    const added = ['::before', '::after'].map((name) => getComputedStyle(element, name)).find((pseudo) =>
      !['none', 'normal', '""'].includes(pseudo.content) && !['absolute', 'fixed'].includes(pseudo.position)
      && pseudo.display !== 'none')
    if (!added) return
    const block = closest(element, (item) => !['inline', 'contents'].includes(getComputedStyle(item).display))
    const area = visibleArea(block)
    if (area.screenReaderOnly || (block.scrollWidth <= block.clientWidth && block.scrollHeight <= block.clientHeight)) return
    const box = toPage(block.getBoundingClientRect())
    const left = box.left + block.clientLeft
    const right = left + block.clientWidth
    const extent = getComputedStyle(block).direction === 'rtl'
      ? { left: right - block.scrollWidth, right } : { left, right: left + block.scrollWidth }
    const top = box.top + block.clientTop
    const rect = { ...extent, top, bottom: top + block.scrollHeight }
    if (isCut(rect, area)) report(element, `has text added by CSS that ${describeCut(rect, area)}`, added.content.replace(/^"|"$/g, ''))
  }

  function checkElement(element) {
    const style = getComputedStyle(element)
    collectBoxes(element, style)
    checkAddedText(element)
    if (style.position === 'fixed' && isShown(element) && !isAllowed(element)) {
      const { width, height } = element.getBoundingClientRect()
      if (width && height) report(element, 'uses position: fixed, which can cover content on every page. Use a page margin box')
    }
    if (style.webkitLineClamp !== 'none' && isShown(element) && !isAllowed(element) && element.scrollHeight > element.clientHeight + 1) {
      report(element, 'has a line limit that hides text')
    }
    if (!element.matches(REPLACED) || element.parentElement?.closest('svg')) return
    if (isAllowed(element) || !isShown(element) || usedPage(element) !== pageName) return
    const rect = toPage(element.getBoundingClientRect())
    const area = visibleArea(parentOf(element))
    if (area.screenReaderOnly || rect.right === rect.left || rect.bottom === rect.top) return
    if (isCut(rect, area)) report(element, describeCut(rect, area))
    else if (element.matches('iframe, object, embed')) report(element, 'has contents that cannot be checked')
    else if (element.matches('textarea, input') && (element.scrollHeight > element.clientHeight + 1 || element.scrollWidth > element.clientWidth + 1)) {
      report(element, 'is too small for its text', element.value)
    }
  }

  function checkCovers() {
    const covered = new Set()
    for (const line of lines) {
      const cover = covered.has(line.text) ? null : findCover(line)
      if (!cover) continue
      covered.add(line.text)
      report(line.owner, `is covered by <${cover}>`, line.text.data)
    }
  }

  function checkOverlaps() {
    const upright = lines.filter(({ rotated }) => !rotated).sort((a, b) => a.top - b.top)
    upright.forEach((a, index) => {
      for (let next = index + 1; next < upright.length && upright[next].top < a.bottom; next += 1) {
        const b = upright[next]
        const across = Math.min(a.right, b.right) - Math.max(a.left, b.left)
        const down = Math.min(a.bottom, b.bottom) - b.top
        if (a.text !== b.text && across > 2 && down > Math.min(a.bottom - a.top, b.bottom - b.top) / 2) {
          report(b.owner, `overlaps "${a.text.data.trim().slice(0, 30)}"`, b.text.data)
        }
      }
    })
  }

  function walk(root) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT)
    for (let node = walker.currentNode; node; node = walker.nextNode()) {
      if (node.nodeType === Node.TEXT_NODE) checkText(node)
      else if (node.nodeType === Node.ELEMENT_NODE) {
        checkElement(node)
        if (node.shadowRoot) walk(node.shadowRoot)
      }
    }
  }

  walk(document.body)
  checkCovers()
  checkOverlaps()
  helper.remove()
  scrollTo(0, 0)
  return [...new Set(problems)]
}
