// Everything in this folder is portable: it does not use the rest of Sheetfed and can be replaced.
const DEFAULT_STYLE = { color: '#c00000', 'font-family': 'sans-serif', 'font-size': '10pt', 'font-weight': 'bold' }

// Escapes every character, so that text can never end the string or add CSS.
const quote = (text) => `"${[...text].map((c) => `\\${c.codePointAt(0).toString(16)} `).join('')}"`

/**
 * Creates a function that turns a job's markings into page margin boxes, or null for none.
 * It throws if the markings are not valid.
 *
 * style      CSS properties for the markings. Replaces the default style. To use a supplied font,
 *            set font-family to its name.
 * maxLength  Longest classification or handling text allowed.
 *
 * Returns { page name: { box name: { property: value } } }. The name '' is for all other pages.
 */
export function createMarkings({ style = DEFAULT_STYLE, maxLength = 80 } = {}) {
  if (style === null || typeof style !== 'object' || Array.isArray(style)) throw new Error('Marking style must be an object.')
  if (!(Number.isInteger(maxLength) && maxLength > 0)) throw new Error('Marking maxLength must be a whole number above 0.')

  function makeBoxes(marking, where, ...otherFields) {
    if (marking === null || typeof marking !== 'object' || Array.isArray(marking)) throw new Error(`${where} must be an object.`)
    const unknown = Object.keys(marking).find((key) => !['classification', 'handling', ...otherFields].includes(key))
    if (unknown) throw new Error(`Unknown field: ${where}.${unknown}`)
    const lines = ['classification', 'handling'].filter((name) => marking[name] !== undefined).map((name) => {
      const text = marking[name]
      if (typeof text !== 'string' || !text.trim() || /\p{Cc}/u.test(text) || text.length > maxLength) {
        throw new Error(`Invalid ${where}.${name}. Use one line of up to ${maxLength} characters.`)
      }
      return quote(text)
    })
    if (!lines.length) throw new Error(`${where} needs a classification or handling marking.`)
    const box = { ...style, 'text-align': 'center', 'white-space': 'pre', content: lines.join(' "\\a " ') }
    return { 'top-center': box, 'bottom-center': box }
  }

  return (markings) => {
    if (markings === undefined || Object.keys(markings).length === 0) return null
    const { pages = {} } = markings
    if (pages === null || typeof pages !== 'object' || Array.isArray(pages)) throw new Error('markings.pages must be an object.')
    // The usual marking is required, so that no page is left without one.
    const result = { '': makeBoxes(markings, 'markings', 'pages') }
    for (const [name, marking] of Object.entries(pages)) result[name] = makeBoxes(marking, `markings.pages.${name}`)
    return result
  }
}
