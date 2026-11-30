/** Strict mode refused the requested markings. */
export class MarkingError extends Error {}

const escape = (text) => text.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`)

// Anything except unset, empty, "0" or "false" turns strict mode on, so "true", "yes" and "on" all work.
const isOn = (value = '') => !['', '0', 'false'].includes(value.trim().toLowerCase())

const allowed = (value = '') => value.split('|').map((item) => item.trim()).filter(Boolean)

/**
 * Checks the requested markings and returns the header/footer HTML that prints them.
 * Checking and composing happen together so that bands cannot be composed without the check.
 * Values are compared exactly. This code does not know any marking scheme or ranking.
 */
export function composeMarkings({ classification, handling, color = '#c00000' } = {}, env, strict) {
  if (strict || isOn(env.STRICT_MARKINGS)) {
    if (!classification) throw new MarkingError('Strict markings: a classification is required.')
    for (const [value, name] of [[classification, 'CLASSIFICATION'], [handling, 'DLM']]) {
      if (value && !allowed(env[name]).includes(value)) {
        throw new MarkingError(`Strict markings: "${value}" is not allowed by ${name}.`)
      }
    }
  }
  if (!classification && !handling) return null
  const lines = [classification && `<b>${escape(classification)}</b>`, handling && escape(handling)]
  return `<div style="width:100%;text-align:center;font:10px sans-serif;color:${color}">${lines.filter(Boolean).join('<br>')}</div>`
}
