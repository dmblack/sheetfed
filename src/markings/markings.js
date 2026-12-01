// Everything in this folder is portable: it does not use the rest of Sheetfed and can be replaced.
const escape = (text) => text.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`)

const DEFAULT_CSS = '.markings { font: 10px sans-serif; color: #c00000 } .classification { font-weight: bold }'

/**
 * Creates a function that turns a job's markings into what Chromium prints, or null for none.
 * It throws if the markings are not valid.
 *
 * css        Styles for .markings, .classification and .handling. Replaces the default styles.
 * space      Millimetres the styles need at the top and at the bottom of each page.
 * maxLength  Longest marking allowed. Each marking must fit on one line.
 */
export function createMarkings({ css = DEFAULT_CSS, space = 15, maxLength = 80 } = {}) {
  if (typeof css !== 'string' || /<\/style/i.test(css)) throw new Error('Invalid marking css.')
  if (!(space > 0 && Number.isFinite(space))) throw new Error('Marking space must be a number of millimetres above 0.')
  if (!(Number.isInteger(maxLength) && maxLength > 0)) throw new Error('Marking maxLength must be a whole number above 0.')

  return (markings = {}) => {
    const unknown = Object.keys(markings).find((key) => !['classification', 'handling'].includes(key))
    if (unknown) throw new Error(`Unknown field: markings.${unknown}`)
    const lines = []
    for (const name of ['classification', 'handling']) {
      const text = markings[name]
      if (text === undefined) continue
      if (typeof text !== 'string' || !text.trim() || /\p{Cc}/u.test(text) || text.length > maxLength) {
        throw new Error(`Invalid markings.${name}. Use one line of up to ${maxLength} characters.`)
      }
      lines.push(`<div class="${name}">${escape(text)}</div>`)
    }
    if (!lines.length) return null
    const html = `<style>.markings { width: 100%; text-align: center } ${css}</style><div class="markings">${lines.join('')}</div>`
    return { header: html, footer: html, top: space, bottom: space }
  }
}
