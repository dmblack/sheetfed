// Print features that Chromium ignores without an error, and what to do instead. See decision 0005.
const FEATURES = [
  ['target-counter()', /\btarget-counters?\s*\(/i, 'use data-sheetfed-page for page numbers'],
  ['target-text()', /\btarget-text\s*\(/i, 'write the text in the document'],
  ['leader()', /\bleader\s*\(/i, 'use a dotted border'],
  ['string-set', /(^|[{;\s])string-set\s*:/i, 'give each section a page name and a fixed header'],
  ['string()', /\bcontent\s*:[^;}]*\bstring\s*\(/i, 'give each section a page name and a fixed header'],
  ['position: running()', /\bposition\s*:\s*running\s*\(/i, 'use text or an image in a page margin box'],
  ['element()', /\bcontent\s*:[^;}]*\belement\s*\(/i, 'use text or an image in a page margin box'],
  ['float: footnote', /\bfloat\s*:\s*footnote\b/i, 'use data-sheetfed-footnote'],
  ['@footnote', /@footnote\b/i, 'use data-sheetfed-footnote'],
  ['::footnote-call and ::footnote-marker', /::footnote-(call|marker)\b/i, 'style .sheetfed-note-ref and .sheetfed-note'],
  ['@page :nth()', /@page\b[^{};]*:nth\s*\(/i, 'use page names'],
  ['@page :blank', /@page\b[^{};]*:blank\b/i, 'remove it, because Chromium does not add blank pages'],
  ['left or right page breaks', /\b(page-)?break-(before|after)\s*:\s*(left|right|recto|verso)\b/i, 'use "page", because Chromium does not add blank pages'],
  ['crop marks or bleed', /@page\b[^{}]*\{[^{}]*(^|[;\s])(marks|bleed)\s*:/i, 'add them with a finisher']
]

// Replaces comments and strings with spaces, so that their contents cannot look like CSS.
const strip = (css) => css.replace(/\/\*[^]*?(\*\/|$)|"(?:\\[^]|[^"\\\n])*"|'(?:\\[^]|[^'\\\n])*'/g, ' ')

/** Takes the original CSS, because Chromium discards what it does not support. Returns a list of problems. */
export function findUnsupported(sources) {
  const css = sources.map(strip)
  return FEATURES.filter(([, pattern]) => css.some((source) => pattern.test(source)))
    .map(([name, , instead]) => `${name}: ${instead}`)
}

/** Page numbers come from the page's position, so a changed page counter would not match them. */
export const changesPageCounter = (sources) =>
  sources.some((source) => /\bcounter-(reset|set|increment)\s*:[^;}]*\bpage\b/i.test(strip(source)))
