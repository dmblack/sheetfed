/**
 * Looks for content that could be lost, covered, overlapped or on a page with the wrong marking. It
 * lays out the document at the width of each kind of page and measures it. It also measures every page
 * header, footer and marking. This is a guard rail, not a guarantee. Stop page scripts before calling it.
 *
 * Returns { problems, text }. Add data-sheetfed-allow-hidden to an element to skip it and its contents,
 * except for the checks that keep content on pages with the right marking.
 *
 * text lists each piece of text that should be printed, in document order: [element, text, flags]. The flags
 * are 'optional' for text that may be hidden, 'repeats' for text that Chromium repeats on each page, and
 * 'image' for text that Chromium may print as an image.
 */
export async function findLostContent(page, evaluate, markings) {
  const names = Object.keys(markings ?? {}).filter(Boolean)
  await page('Emulation.setEmulatedMedia', { media: 'print' })
  await page('Emulation.setScrollbarsHidden', { hidden: true })
  const problems = new Set()
  const text = []
  try {
    const found = await evaluate(`(${readPages})(${JSON.stringify(markings ?? null)})`)
    for (const problem of found.problems) problems.add(problem)
    for (const { name, width, height } of found.pages) {
      const size = { width: Math.floor(width), height: Math.floor(height) }
      await page('Emulation.setDeviceMetricsOverride', { ...size, deviceScaleFactor: 1, mobile: false })
      const input = JSON.stringify({ name, ...size, marked: names })
      const measured = await evaluate(`(${measure})(${input})`)
      for (const problem of measured.problems) problems.add(problem)
      text.push(...measured.text)
    }
  } finally {
    await page('Emulation.clearDeviceMetricsOverride')
    await page('Emulation.setScrollbarsHidden', { hidden: false })
    await page('Emulation.setEmulatedMedia', { media: '' })
  }
  return { problems: [...problems], text }
}

/** Returns the size and margins of every kind of page, in CSS pixels. */
export async function readPageKinds(page, evaluate) {
  await page('Emulation.setEmulatedMedia', { media: 'print' })
  try {
    const { kinds, rtl } = await evaluate(`(${readPages})(null)`)
    return { kinds, rtl }
  } finally {
    await page('Emulation.setEmulatedMedia', { media: '' })
  }
}

// Runs in the page. Measures the margin boxes, and returns the content size, in CSS pixels, of each
// kind of page the document uses.
function readPages(markings) {
  const MM = 96 / 25.4
  const TOLERANCE = 1
  const SIZES = {
    a3: [297, 420], a4: [210, 297], a5: [148, 210], b4: [250, 353], b5: [176, 250],
    'jis-b4': [257, 364], 'jis-b5': [182, 257], letter: [215.9, 279.4], legal: [215.9, 355.6], ledger: [279.4, 431.8]
  }
  const problems = new Set()
  const probe = document.documentElement.appendChild(document.createElement('div'))
  const probeStyle = document.head.appendChild(document.createElement('style'))
  probe.id = 'sheetfed-probe'
  const toPixels = (value, whole) => {
    probe.style.cssText = `all: initial; position: absolute; visibility: hidden; width: ${value}`
    if (!probe.style.width) throw new Error(`Cannot check the page size or margin "${value}".`)
    return value.endsWith('%') ? (parseFloat(value) / 100) * whole : probe.getBoundingClientRect().width
  }

  // Chromium does not apply page rules in layers in the order that CSS defines.
  const LAYERS = '@page rules inside @layer are not supported. Move them outside it'
  const rules = []
  const collect = (list, owner, sheet) => {
    for (const rule of list) {
      if (rule instanceof CSSPageRule) {
        const [name, ...pseudos] = rule.selectorText.trim().split(':')
        rules.push({ name, pseudos, rule, isMarking: owner?.id === 'sheetfed-markings', sheet, order: rules.length })
      } else if (rule instanceof CSSImportRule) {
        if (!rule.styleSheet) continue
        const before = rules.length
        collect(rule.styleSheet.cssRules, owner, sheet)
        if (rule.layerName !== null && rules.length > before) problems.add(LAYERS)
      } else if (rule instanceof CSSMediaRule) matchMedia(rule.conditionText).matches && collect(rule.cssRules, owner, sheet)
      else if (rule.cssRules && !(rule instanceof CSSStyleRule)) {
        const before = rules.length
        collect(rule.cssRules, owner, sheet)
        if (rule instanceof CSSLayerBlockRule && rules.length > before) problems.add(LAYERS)
      }
    }
  }
  for (const [index, sheet] of [...document.styleSheets, ...document.adoptedStyleSheets].entries()) {
    if (!sheet.disabled && matchMedia(sheet.media.mediaText || 'all').matches) collect(sheet.cssRules, sheet.ownerNode, index)
  }

  if (markings) {
    const reserved = new Set(Object.values(markings).flatMap((boxes) => Object.keys(boxes)))
    for (const { rule, isMarking } of rules) {
      if (isMarking) continue
      for (const { name } of rule.cssRules) {
        if (reserved.has(name)) problems.add(`@page uses @${name}, which is reserved for markings`)
      }
      for (const property of ['writing-mode', 'background-color', 'background-image']) {
        const value = rule.style.getPropertyValue(property)
        if (value && !['initial', 'none', 'transparent', 'rgba(0, 0, 0, 0)'].includes(value)) {
          problems.add(`@page uses ${property}, which can hide markings`)
        }
      }
    }
    // Margin boxes inherit these from <html>, even when their own styles are reset.
    const html = getComputedStyle(document.documentElement)
    const unsafe = {
      zoom: html.zoom !== '1',
      display: html.display !== 'block',
      'color-scheme': html.colorScheme.includes('dark') && !html.colorScheme.includes('light'),
      'font-variant-caps': html.fontVariantCaps !== 'normal',
      '-webkit-text-fill-color': html.webkitTextFillColor !== html.color,
      '-webkit-text-security': html.webkitTextSecurity !== 'none',
      '-webkit-text-stroke': parseFloat(html.webkitTextStrokeWidth) > 0
    }
    for (const [property, isUnsafe] of Object.entries(unsafe)) {
      if (isUnsafe) problems.add(`<html> uses ${property}, which can hide or change markings`)
    }
    for (const [name, boxes] of Object.entries(markings)) {
      const own = rules.filter((item) => item.isMarking && item.name === name).flatMap(({ rule }) => [...rule.cssRules])
      for (const box of Object.keys(boxes)) {
        const content = own.find((item) => item.name === box)?.style.getPropertyValue('content')
        if (!content || ['none', 'normal', 'initial', 'inherit', 'unset', 'revert', '""'].includes(content)) problems.add(`The marking for @${box} could not be added`)
      }
    }
  }

  // Later styles in the list win, but !important declarations always come first.
  function cascade(styles) {
    const result = new Map()
    for (const style of styles) {
      for (const property of style) {
        const important = style.getPropertyPriority(property) === 'important'
        if (important || !result.get(property)?.important) {
          result.set(property, { value: style.getPropertyValue(property), important })
        }
      }
    }
    return (property, initial) => (property === undefined ? result : result.get(property)?.value || initial)
  }

  // This is the order that Chromium uses. Later stylesheets win, even if their page rules are less
  // specific. In one stylesheet, a page name outranks :first and :blank, which outrank :left and :right.
  const specificity = ({ name, pseudos }) => (name ? 100 : 0)
    + pseudos.reduce((total, pseudo) => total + (['first', 'blank'].includes(pseudo) ? 10 : 1), 0)

  const kinds = []
  function readPage(name, context) {
    const matching = rules
      .filter((item) => ['', name].includes(item.name) && item.pseudos.every((pseudo) => context.includes(pseudo)))
      .sort((a, b) => a.sheet - b.sheet || specificity(a) - specificity(b) || a.order - b.order)
    const read = cascade(matching.map(({ rule }) => rule.style))
    const words = read('size', 'auto').toLowerCase().split(/\s+/)
    const named = words.find((item) => SIZES[item])
    const lengths = words.filter((item) => /^[\d.]/.test(item) || item.includes('('))
    let [width, height] = named ? SIZES[named].map((mm) => mm * MM) : [816, 1056] // Chromium's default is Letter.
    if (lengths.length) [width, height = width] = lengths.map((item) => toPixels(item, 0))
    if (words.includes('landscape') && width < height) [width, height] = [height, width]
    if (words.includes('portrait') && width > height) [width, height] = [height, width]

    const widths = { thin: '1px', medium: '3px', thick: '5px' }
    const margin = {}
    const inner = {}
    for (const [side, whole] of [['left', width], ['right', width], ['top', height], ['bottom', height]]) {
      const value = read(`margin-${side}`, '1cm')
      const border = read(`border-${side}-style`, 'none') === 'none' ? '0px' : read(`border-${side}-width`, '3px')
      margin[side] = toPixels(value === 'auto' ? '0px' : value, whole)
      inner[side] = toPixels(read(`padding-${side}`, '0px'), whole) + toPixels(widths[border] ?? border, whole)
    }
    const across = width - margin.left - margin.right
    const down = height - margin.top - margin.bottom
    measureBoxes(matching, read, margin, across, down)
    const content = { width: across - inner.left - inner.right, height: down - inner.top - inner.bottom }
    kinds.push({
      context: context.join(' '), width, height, contentWidth: content.width, contentHeight: content.height,
      bottomInset: margin.bottom + inner.bottom
    })
    return { name, ...content }
  }

  // Lets the browser lay out a margin box's content on one line, unless it contains line breaks.
  function measureBox(pageStyle, boxStyle) {
    if (['none', 'normal'].includes(boxStyle('content', 'normal'))) return { width: 0, height: 0 }
    probe.style.cssText = ''
    for (const [property, { value }] of pageStyle()) {
      if (!/^(size|margin|padding|border|page)/.test(property)) probe.style.setProperty(property, value)
    }
    probe.style.cssText += `; display: block; position: absolute; visibility: hidden; left: 0; top: 0; width: max-content;
      height: auto; margin: 0; padding: 0; border: 0; text-indent: 0; counter-reset: page 88888 pages 88888`
    const skip = /^(width|height|min-|max-|margin|vertical-align|overflow|inline-size|block-size)/
    const declarations = [...boxStyle()].filter(([property]) => !skip.test(property))
      .map(([property, { value }]) => `${property}: ${value}`).join('; ')
    probeStyle.textContent = `#sheetfed-probe::before { ${declarations}; display: inline-block; position: static; vertical-align: top }
      #sheetfed-probe { line-height: 0; font-size: inherit }
      #sheetfed-probe::before { line-height: ${boxStyle('line-height', 'normal')} }`
    const { width, height } = probe.getBoundingClientRect()
    return { width, height }
  }

  function measureBoxes(matching, pageStyle, margin, across, down) {
    const styles = new Map()
    for (const { rule } of matching) {
      for (const box of rule.cssRules) styles.set(box.name, [...(styles.get(box.name) ?? []), box.style])
    }
    const sizes = {}
    for (const [name, list] of styles) {
      const read = cascade(list)
      const { width, height } = measureBox(pageStyle, read)
      const side = name.split('-')[0]
      const corner = name.endsWith('corner')
      const isTall = side === 'left' || side === 'right'
      const room = {
        width: corner ? margin[name.split('-')[1]] : isTall ? margin[side] : across,
        height: isTall ? down : margin[side]
      }
      const given = (property, whole) => {
        const value = read(property, 'auto')
        return value === 'auto' ? null : toPixels(value, whole)
      }
      const set = { width: given('width', room.width), height: given('height', room.height) }
      const fits = width <= Math.min(room.width, set.width ?? Infinity) + TOLERANCE
        && height <= Math.min(room.height, set.height ?? Infinity) + TOLERANCE
      if ((width || height) && !fits) {
        problems.add(`@${name} does not fit in the page margin. It needs ${Math.ceil(width)} x ${Math.ceil(height)} px, `
          + `but has ${Math.floor(Math.min(room.width, set.width ?? Infinity))} x ${Math.floor(Math.min(room.height, set.height ?? Infinity))} px`)
      }
      sizes[name] = { width: Math.max(width, set.width ?? 0), height: Math.max(height, set.height ?? 0) }
    }
    const edges = [
      ['top', ['top-left', 'top-center', 'top-right'], 'width', across],
      ['bottom', ['bottom-left', 'bottom-center', 'bottom-right'], 'width', across],
      ['left', ['left-top', 'left-middle', 'left-bottom'], 'height', down],
      ['right', ['right-top', 'right-middle', 'right-bottom'], 'height', down]
    ]
    for (const [edge, names, length, room] of edges) {
      const [first, middle, last] = names.map((name) => sizes[name]?.[length] ?? 0)
      // The middle box stays in the centre, so both sides need as much room as the larger one.
      const needed = middle ? middle + 2 * Math.max(first, last) : first + last
      if (needed > room + TOLERANCE) {
        problems.add(`The boxes along the ${edge} of the page do not fit side by side. They need ${Math.ceil(needed)} px, but have ${Math.floor(room)} px`)
      }
    }
  }

  const all = [...document.querySelectorAll('body, body *')]
  const names = new Set(['', ...all.filter((element) => element.checkVisibility())
    .map((element) => getComputedStyle(element).page).filter((name) => name !== 'auto')])
  for (const name of Object.keys(markings ?? {})) {
    if (!names.has(name)) problems.add(`There is a marking for pages named "${name}", but the document does not use that name`)
  }
  // A page can be first as well as left or right. Use the narrowest, as content could be on any of them.
  const contexts = [[], ['left'], ['right'], ['first', 'left'], ['first', 'right'], ['blank', 'left'], ['blank', 'right']]
  const pages = [...names].map((name) => contexts.map((context) => readPage(name, context))
    .reduce((a, b) => (b.width < a.width ? b : a)))
  probe.remove()
  probeStyle.remove()
  if (pages.some(({ width, height }) => !(width >= 1 && height >= 1))) throw new Error('The page margins leave no room for content.')
  return { pages, problems: [...problems], kinds, rtl: getComputedStyle(document.documentElement).direction === 'rtl' }
}

// Runs in the page, at the content width of one kind of page.
function measure({ name: pageName, width: pageWidth, height: pageHeight, marked }) {
  const ALLOW = 'data-sheetfed-allow-hidden'
  const TOLERANCE = 1.5
  const REPLACED = 'img, svg, canvas, video, iframe, object, embed, textarea, input, select'
  const problems = []
  const expected = []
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
    // Chromium prints filtered or reflected content as an image, so its text cannot be read from the PDF.
    if (style.filter !== 'none' || style.backdropFilter !== 'none' || style.webkitBoxReflect !== 'none') area.filtered = element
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
    for (const [, color, x, y, spread] of style.boxShadow.matchAll(/(rgba?\([^)]*\)) (\S+)px (\S+)px \S+px (\S+)px(?! inset)/g)) {
      if (Number(/^rgba\(.*,\s*([\d.]+)\)$/.exec(color)?.[1] ?? 1) <= 0.5 || !(Number(spread) > 0 || Number(x) || Number(y))) continue
      const [moveX, moveY, grow] = [Number(x), Number(y), Number(spread)]
      addBox({
        left: rect.left + moveX - grow, right: rect.right + moveX + grow,
        top: rect.top + moveY - grow, bottom: rect.bottom + moveY + grow, element, shadow: rect
      })
    }
    for (const name of ['::before', '::after']) {
      const pseudo = getComputedStyle(element, name)
      if (pseudo.content === 'none' || !['absolute', 'fixed'].includes(pseudo.position)) continue
      const hasText = !['normal', '""'].includes(pseudo.content)
      if (pseudo.position === 'fixed') report(element, 'has a ::before or ::after with position: fixed, which can cover content')
      if (marked.length && hasText) report(element, 'has positioned text added by CSS, which could be on a page with a different marking')
      const container = style.position === 'static' ? element.offsetParent ?? document.body : element
      const origin = toPage(container.getBoundingClientRect())
      const left = origin.left + container.clientLeft + (parseFloat(pseudo.left) || 0)
      const top = origin.top + container.clientTop + (parseFloat(pseudo.top) || 0)
      const size = (a, b, value) => (pseudo.boxSizing === 'border-box' ? 0 : parseFloat(pseudo[a]) + parseFloat(pseudo[b])) + parseFloat(value)
      const right = left + size('paddingLeft', 'paddingRight', pseudo.width)
      const bottom = top + size('paddingTop', 'paddingBottom', pseudo.height)
      if (!(right > left && bottom > top)) continue
      const area = visibleArea(element)
      if (hasText && usedPage(element) === pageName && !area.screenReaderOnly && isCut({ left, top, right, bottom }, area)) {
        report(element, `has text added by CSS that ${describeCut({ left, top, right, bottom }, area)}`, pseudo.content.replace(/^"|"$/g, ''))
      }
      if (!(Number(pseudo.zIndex) < 0) && paintsStyle(pseudo)) addBox({ left, top, right, bottom, element, pseudo: name })
    }
  }

  // Finds what covers a line. Checks three points, and asks the browser only when a painted box is there.
  function findCover({ owner, behind, ...rect }) {
    const y = (rect.top + rect.bottom) / 2
    const inset = Math.min(2, (rect.right - rect.left) / 4)
    for (const x of [rect.left + inset, (rect.left + rect.right) / 2, rect.right - inset]) {
      const boxes = (bands.get(Math.floor(y / BAND)) ?? []).filter((box) =>
        x >= box.left && x <= box.right && y >= box.top && y <= box.bottom
        && (box.shadow
          ? !box.element.contains(owner) && (x < box.shadow.left || x > box.shadow.right || y < box.shadow.top || y > box.shadow.bottom)
          : box.pseudo || behind || !box.element.contains(owner)))
      if (!boxes.some((box) => box.element !== owner || box.pseudo)) continue
      // elementsFromPoint cannot find shadows, so any solid shadow over text is a problem.
      const shadow = boxes.find((box) => box.shadow)
      if (shadow) return `the shadow of ${shadow.element.localName}`
      // It also cannot separate an element from its own ::before or ::after.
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

  const readColor = (value) => {
    const parts = /^rgba?\(([^)]*)\)$/.exec(value)?.[1].split(/[\s,/]+/).map(Number)
    return parts && { rgb: parts.slice(0, 3), alpha: parts[3] ?? 1 }
  }
  const invisible = new Map()
  function findInvisibleColor(owner) {
    if (!invisible.has(owner)) invisible.set(owner, checkColor(owner))
    return invisible.get(owner)
  }
  function checkColor(owner) {
    const style = getComputedStyle(owner)
    if (owner instanceof SVGElement || style.backgroundClip === 'text' || style.textShadow !== 'none') return null
    if (parseFloat(style.webkitTextStrokeWidth) > 0) return null
    const color = readColor(style.webkitTextFillColor)
    if (!color) return null
    if (color.alpha < 0.1) return 'is transparent'
    const painted = closest(owner, (item) => paints(item))
    if (painted && getComputedStyle(painted).backgroundImage !== 'none') return null
    const background = painted ? readColor(getComputedStyle(painted).backgroundColor) : { rgb: [255, 255, 255] }
    if (!background || color.rgb.some((value, index) => Math.abs(value - background.rgb[index]) > 8)) return null
    // The text may be on something else, such as a picture placed behind it.
    const rect = toPage(owner.getBoundingClientRect())
    const y = (rect.top + rect.bottom) / 2
    scrollTo(0, Math.max(0, y - innerHeight / 4))
    const stack = owner.getRootNode().elementsFromPoint((rect.left + rect.right) / 2 - scrollX, y - scrollY)
    const below = stack.slice(stack.indexOf(owner) + 1).find((item) => paints(item))
    return below && below !== painted && !below.contains(owner) ? null : 'is the same colour as its background'
  }

  // When pages have different markings, each section must start on its own page and stay there.
  const keyOf = (name) => (marked.includes(name) ? name : '')
  const sectionOf = (element) => closest(element, (item) => parentOf(item) === document.body)
  function checkSections() {
    const wrong = 'could put content on a page with a different marking'
    for (const element of [document.documentElement, document.body]) {
      const style = getComputedStyle(element)
      const plain = style.display === 'block' && style.columnCount === 'auto' && style.columnWidth === 'auto'
        && style.float === 'none' && style.position === 'static' && style.contain === 'none' && style.writingMode === 'horizontal-tb'
        && [style.transform, style.translate, style.rotate, style.scale].every((value) => value === 'none')
      if (!plain) report(element, `must be a normal block without columns, because it ${wrong}`, '')
    }
    const start = getComputedStyle(document.body).page
    if (start !== 'auto') report(document.body, 'must not set a page name when pages have different markings', '')
    let last = null
    for (const node of document.body.childNodes) {
      if (node.nodeType === Node.TEXT_NODE && node.data.trim()) problems.push(`Text directly inside <body> ${wrong}: "${node.data.trim().slice(0, 40)}"`)
      if (node.nodeType !== Node.ELEMENT_NODE) continue
      const style = getComputedStyle(node)
      if (style.display === 'none') continue
      const plain = ['block', 'flow-root', 'list-item', 'table', 'flex', 'grid'].includes(style.display)
        && style.float === 'none' && style.position === 'static' && !/size|strict/.test(style.contain)
        && [style.transform, style.translate, style.rotate, style.scale].every((value) => value === 'none')
        && parseFloat(style.marginTop) >= 0 && parseFloat(style.marginBottom) >= 0
      if (!plain) report(node, `must be a normal block, because it ${wrong}`)
      const box = toPage(node.getBoundingClientRect())
      if (last && box.top < last.bottom - TOLERANCE) report(node, `overlaps the section before it, so it ${wrong}`)
      if (!last || box.bottom > last.bottom) last = box
    }
  }
  // This ignores data-sheetfed-allow-hidden: hiding content is different from marking it wrongly.
  function checkSection(element, rects) {
    if (!marked.length || !element.checkVisibility()) return
    const section = sectionOf(element)
    if (!section) return
    const name = usedPage(section)
    if (keyOf(usedPage(element)) !== keyOf(name)) {
      return report(element, 'has a different marking from its section. Put each marked section directly inside <body>')
    }
    if (name !== pageName) return
    const box = toPage(section.getBoundingClientRect())
    if (rects().map(toPage).some((rect) => rect.bottom > rect.top && rect.right > rect.left
      && (rect.top < box.top - TOLERANCE || rect.bottom > box.bottom + TOLERANCE))) {
      report(element, 'extends outside its section, so it could be on a page with a different marking')
    }
  }

  const lines = []
  // Chromium repeats table headers and footers, and fixed elements, on each page.
  const repeating = new Map([[null, false]])
  function repeats(element) {
    if (!repeating.has(element)) {
      const { display, position } = getComputedStyle(element)
      repeating.set(element, display === 'table-header-group' || display === 'table-footer-group' || position === 'fixed'
        || repeats(parentOf(element)))
    }
    return repeating.get(element)
  }

  function checkText(text) {
    const owner = text.parentElement ?? text.getRootNode().host
    if (!text.data.trim() || !owner || owner.matches('script, style, noscript, template, title, textarea, option')) return
    checkSection(owner, () => {
      const range = document.createRange()
      range.selectNodeContents(text)
      return [...range.getClientRects()]
    })
    if (usedPage(owner) !== pageName) return
    // The text that should be printed, to compare with the finished PDF. Text without a box is not printed.
    const flags = repeats(owner) ? ['repeats'] : []
    // Chromium draws shadows and strokes as more copies of the text, and emphasis marks as more text.
    const { textShadow, webkitTextStrokeWidth, textEmphasisStyle } = getComputedStyle(owner)
    const shadows = textShadow === 'none' ? 0 : textShadow.split(/,(?![^(]*\))/).length
    const copies = shadows + (parseFloat(webkitTextStrokeWidth) > 0 ? 1 : 0)
    if (copies || textEmphasisStyle !== 'none') {
      flags.push('effects', `copies:${copies}`)
      const marks = /^"(.*)"$/.exec(textEmphasisStyle)?.[1]
      if (marks) flags.push(`marks:${marks}`)
    }
    const expect = (...more) => expected.push([owner.localName, text.data, [...flags, ...more]])
    const printed = document.createRange()
    printed.selectNodeContents(text)
    if (isShown(owner) && printed.getClientRects().length) {
      const area = visibleArea(owner)
      const optional = isAllowed(owner) || area.screenReaderOnly || area.shaped || findInvisibleColor(owner)
      expect(...(optional ? ['optional'] : []), ...(area.filtered ? ['image'] : []))
    }
    if (isAllowed(owner)) return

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

    const hidden = findInvisibleColor(owner)
    if (hidden) return report(owner, hidden, text.data)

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
    if (marked.length && style.position === 'fixed' && element.checkVisibility()) {
      report(element, 'uses position: fixed, so it would be on pages with different markings')
    }
    if (marked.length) checkSection(element, () => (element.matches(REPLACED) ? [element.getBoundingClientRect()] : []))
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

  if (marked.length) checkSections()
  walk(document.body)
  checkCovers()
  checkOverlaps()
  helper.remove()
  scrollTo(0, 0)
  return { problems: [...new Set(problems)], text: expected }
}
