/** Returns an error message for missing characters in the PDF, or null if there are none. */
export async function findMissingCharacters({ pages, readItems }, evaluate) {
  const affected = pages.map((_, page) => page).filter((page) => readItems(page).some(({ missing }) => missing))
  if (!affected.length) return null
  const found = await evaluate(`(${explain})()`)
  const list = affected.slice(0, 10).map((page) => page + 1).join(', ') + (affected.length > 10 ? ', ...' : '')
  const reasons = found.length ? found
    : ['The character could not be identified. It may be in an SVG, a page header or text added by CSS']
  return `Some characters are not in any available font, so they would not be readable (page ${list}):\n  ${reasons.join('\n  ')}`
}

// Runs in the page. A missing character looks the same as one that no font can have.
function explain() {
  const canvas = Object.assign(document.createElement('canvas'), { width: 60, height: 60 })
  const context = canvas.getContext('2d', { willReadFrequently: true })
  const draw = (font, text) => {
    context.clearRect(0, 0, 60, 60)
    context.font = font
    context.fillText(text, 10, 40)
    return context.getImageData(0, 0, 60, 60).data.join()
  }
  const cache = new Map()
  const isMissing = (font, character) => {
    const key = `${font}\n${character}`
    if (!cache.has(key)) cache.set(key, draw(font, character) === draw(font, '\u{10FFFF}'))
    return cache.get(key)
  }
  const results = new Map()
  const check = (text, style, where) => {
    const font = `${style.fontStyle || 'normal'} ${style.fontWeight || 400} 24px ${style.fontFamily || 'serif'}`
    for (const character of new Set(text)) {
      if (!/[\p{L}\p{N}\p{P}\p{S}\p{M}\p{Co}\p{Cn}]/u.test(character) || !isMissing(font, character)) continue
      const code = `U+${character.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}`
      const key = `${code} ${where}`
      if (!results.has(key)) results.set(key, `${code} "${character}" in ${where} (font-family: ${style.fontFamily})`)
    }
  }
  const describe = (element, text) => `<${element.localName}> "${text.replace(/\s+/g, ' ').trim().slice(0, 40)}"`
  const walk = (root) => {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT)
    for (let node = walker.currentNode; node; node = walker.nextNode()) {
      const element = node.nodeType === Node.TEXT_NODE ? node.parentElement ?? node.getRootNode().host : node
      if (!element?.checkVisibility || !element.checkVisibility() || element.matches('script, style, template')) continue
      if (node.nodeType === Node.TEXT_NODE) check(node.data, getComputedStyle(element), describe(element, node.data))
      else if (node.nodeType === Node.ELEMENT_NODE) {
        for (const name of ['::before', '::after', '::marker']) {
          const style = getComputedStyle(element, name)
          if (!['none', 'normal'].includes(style.content)) check(style.content, style, `<${element.localName}>${name}`)
        }
        if (node.shadowRoot) walk(node.shadowRoot)
      }
    }
  }
  walk(document.body)
  const readRules = (rules) => {
    for (const rule of rules) {
      if (rule instanceof CSSPageRule) {
        const base = getComputedStyle(document.documentElement)
        for (const box of rule.cssRules) {
          const { fontFamily, fontStyle, fontWeight, content } = box.style
          check(content, {
            fontFamily: fontFamily && fontFamily !== 'initial' ? fontFamily : base.fontFamily, fontStyle, fontWeight
          }, `@${box.name} in @page`)
        }
      } else if (rule.cssRules && !(rule instanceof CSSStyleRule)) readRules(rule.cssRules)
    }
  }
  for (const sheet of [...document.styleSheets, ...document.adoptedStyleSheets]) readRules(sheet.cssRules)
  return [...results.values()].slice(0, 10)
}
