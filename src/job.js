import { readFile, realpath } from 'node:fs/promises'
import { posix, resolve, sep } from 'node:path'
import { WATERMARK_PRESETS } from './docbook/watermark.js'

/** The job itself is wrong. Retrying it unchanged will not help. */
export class JobError extends Error {}

/** Refuses the job with up to 10 of its problems, if it has any. */
export function refuseAll(title, problems, note = '') {
  if (!problems.length) return
  const more = problems.length > 10 ? `\n  and ${problems.length - 10} more` : ''
  throw new JobError(`${title}:\n  ${problems.slice(0, 10).join('\n  ')}${more}${note ? `\n${note}` : ''}`)
}

const PAGE_VALUE = /^[\w.#%(), -]+$/
// Unknown fields are errors: a misspelt "markings" must not produce an unmarked document.
function only(value, where, ...keys) {
  if (value === undefined) return
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new JobError(`${where} must be an object.`)
  const unknown = Object.keys(value).find((key) => !keys.includes(key))
  if (unknown) throw new JobError(`Unknown field: ${where}.${unknown}`)
}

function text(value, where, pattern = /\S/) {
  if (value !== undefined && (typeof value !== 'string' || !pattern.test(value))) throw new JobError(`Invalid ${where}.`)
}

function list(value, where) {
  if (value !== undefined && !Array.isArray(value)) throw new JobError(`${where} must be a list.`)
  return value ?? []
}

function required(value, where) {
  if (value === undefined) throw new JobError(`Missing ${where}.`)
  text(value, where)
}

// DocBook documents are XML. Everything else is HTML.
export const isDocBook = (job) => /\.(xml|dbk)$/i.test(job?.document ?? '')

export function validate(job) {
  only(job, 'job', 'document', 'allowQuirksMode', 'metadata', 'fonts', 'styles', 'style', 'scripts', 'page', 'markings', 'watermark', 'target')
  required(job?.document, 'document')
  if (![undefined, true, false].includes(job.allowQuirksMode)) throw new JobError('Invalid allowQuirksMode.')
  if (![undefined, 'full', 'minimal'].includes(job.metadata)) throw new JobError('metadata must be "full" or "minimal".')
  // For DocBook, styles are data that docbook/styles.js checks. For HTML, they are CSS files.
  if (!isDocBook(job)) list(job.styles, 'styles').forEach((path) => required(path, 'styles'))
  /** Select exactly one built-in document-wide preset for the DocBook publishing route. */
  if (job.watermark !== undefined) {
    if (!isDocBook(job)) throw new JobError('watermark can only be used with a DocBook document.')
    if (typeof job.watermark !== 'string' || !Object.hasOwn(WATERMARK_PRESETS, job.watermark)) {
      throw new JobError(`watermark must be one of: ${Object.keys(WATERMARK_PRESETS).join(', ')}.`)
    }
  }
  list(job.scripts, 'scripts').forEach((path) => required(path, 'scripts'))
  for (const font of list(job.fonts, 'fonts')) {
    only(font, 'font', 'family', 'source', 'weight', 'style')
    required(font?.family, 'font.family')
    required(font?.source, 'font.source')
    text(font.weight, 'font.weight')
    text(font.style, 'font.style')
  }
  only(job.style, 'style', ...Object.keys(job.style ?? {}))
  for (const [name, value] of Object.entries(job.style ?? {})) {
    text(name, 'style name', /^[a-z][A-Za-z0-9]*$/)
    required(value, `style.${name}`)
  }
  only(job.page, 'page', 'size', 'orientation', 'margins', 'border', 'padding', 'numbers', 'parts')
  for (const name of ['size', 'margins', 'border', 'padding']) text(job.page?.[name], `page.${name}`, PAGE_VALUE)
  text(job.page?.orientation, 'page.orientation', /^(portrait|landscape)$/)
  if (![undefined, true, false].includes(job.page?.numbers)) throw new JobError('Invalid page.numbers.')
  // Parts of a DocBook document, by xml:id, that are printed with the page turned the other way.
  if (job.page?.parts !== undefined && !isDocBook(job)) throw new JobError('page.parts can only be used with a DocBook document.')
  only(job.page?.parts, 'page.parts', ...Object.keys(job.page?.parts ?? {}))
  for (const [id, part] of Object.entries(job.page?.parts ?? {})) {
    only(part, `page.parts.${id}`, 'orientation')
    required(part.orientation, `page.parts.${id}.orientation`)
    text(part.orientation, `page.parts.${id}.orientation`, /^(portrait|landscape)$/)
  }
  only(job.markings, 'markings', ...Object.keys(job.markings ?? {})) // The marking function checks the fields.
  only(job.target, 'target', 'type', 'date', 'attachments', 'conformance')
  if (job.target?.type !== 'pdf') throw new JobError('target.type must be "pdf".')
  /** Restrict archival profiles to the publishing engine that can produce them. */
  if (job.target.conformance !== undefined) {
    if (!isDocBook(job)) throw new JobError('target.conformance can only be used with a DocBook document.')
    if (!['PDF/A-1b', 'PDF/A-2b', 'PDF/A-3b'].includes(job.target.conformance)) {
      throw new JobError('target.conformance must be PDF/A-1b, PDF/A-2b or PDF/A-3b.')
    }
  }
  if (job.target.date !== undefined) {
    // A PDF date has whole seconds, and Sheetfed writes it in place of the date the tool wrote, at the same length.
    const time = new Date(job.target.date)
    const iso = Number.isNaN(time.getTime()) ? '' : time.toISOString().replace('.000Z', 'Z')
    if (iso !== job.target.date || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(iso)) {
      throw new JobError('target.date must look like 2026-12-01T00:00:00Z.')
    }
  }
  const names = new Set()
  for (const file of list(job.target.attachments, 'target.attachments')) {
    only(file, 'attachment', 'name', 'source', 'mediaType', 'description')
    required(file?.name, 'attachment.name')
    required(file?.source, 'attachment.source')
    text(file.mediaType, 'attachment.mediaType')
    text(file.description, 'attachment.description')
    if (names.has(file.name)) throw new JobError(`Duplicate attachment: ${file.name}`)
    names.add(file.name)
  }
}

/**
 * Returns a reader for files in root, plus any supplied by name. A supplied file is a path (string) or
 * its contents (Uint8Array), and is used instead of a file with the same name in root.
 * Files in root cannot be outside it, even when they are symbolic links.
 */
export async function reader(root, files = {}) {
  const supplied = new Map(Object.entries(files))
  for (const [name, source] of supplied) {
    if (!name || name.startsWith('/') || name.includes('\\') || posix.normalize(name) !== name || /^\.\.?(\/|$)/.test(name)) {
      throw new JobError(`Invalid name for a supplied file: ${name}`)
    }
    if (typeof source !== 'string' && !(source instanceof Uint8Array)) {
      throw new JobError(`Supplied file ${name} must be a path or a Uint8Array.`)
    }
  }
  const base = await realpath(root)
  const prefix = base.endsWith(sep) ? base : base + sep
  return async (path) => {
    const source = supplied.get(posix.normalize(path))
    if (source !== undefined) return typeof source === 'string' ? readFile(source) : Buffer.from(source)
    const file = await realpath(resolve(base, path))
    if (!file.startsWith(prefix)) throw new Error(`Outside the job folder: ${path}`)
    return readFile(file)
  }
}
