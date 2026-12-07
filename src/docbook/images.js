import { readXml } from '../fo.js'

// A path inside the job folder, of names made of letters, numbers, ".", "-" and "_", that is not hidden and cannot
// leave the folder, such as images/logo.png. FOP reads it as a URL, so it cannot have spaces or other characters.
export const IMAGE_PATH = /^[\w-][\w.-]*(\/[\w-][\w.-]*)*$/u

// The media type of an image that checkImage accepts, from its first bytes.
export function imageType(bytes) {
  const starts = (...values) => values.every((value, at) => bytes[at] === value)
  if (starts(0x89, 0x50, 0x4e, 0x47)) return 'image/png'
  if (starts(0xff, 0xd8, 0xff)) return 'image/jpeg'
  if (starts(0x47, 0x49, 0x46, 0x38)) return 'image/gif'
  return 'image/svg+xml'
}

/**
 * Returns the problems with an image that a DocBook document uses: it must be a PNG, JPEG, GIF or SVG image. An SVG
 * image must not refer to anything outside itself, such as another file, a script or a style sheet, because the
 * SVG library could read files outside the job folder. It must not have text of its own either, which the text
 * checks cannot find in the document.
 */
export function checkImage(path, bytes) {
  const starts = (...values) => values.every((value, at) => bytes[at] === value)
  if (starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return []
  if (starts(0xff, 0xd8, 0xff)) return []
  if (starts(0x47, 0x49, 0x46, 0x38) && (bytes[4] === 0x37 || bytes[4] === 0x39) && bytes[5] === 0x61) return []
  let text
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return [`${path} is not a PNG, JPEG, GIF or SVG image.`]
  }
  if (!/^\s*(<\?xml[^>]*>\s*)?(<!--[^]*?-->\s*)*<(\w+:)?svg[\s>]/u.test(text)) return [`${path} is not a PNG, JPEG, GIF or SVG image.`]
  const problems = new Set()
  try {
    readXml(text, {
      open(name, attributes) {
        const local = name.replace(/^.*:/, '')
        if (['script', 'foreignObject', 'iframe', 'handler', 'listener'].includes(local)) problems.add(`${path} has <${name}>, which SVG images cannot have here.`)
        if (['text', 'tspan', 'textPath', 'tref'].includes(local)) problems.add(`${path} has text, which Sheetfed cannot check. Turn the text into paths, or put it in the document.`)
        for (const [key, value] of Object.entries(attributes)) {
          const own = key.replace(/^.*:/, '')
          if (own === 'href' && !/^#|^data:image\/(png|jpeg|gif);/i.test(value.trim())) problems.add(`${path} refers to "${value}". An SVG image can only refer to its own parts or to images inside it.`)
          if (/^on/i.test(own)) problems.add(`${path} has the event handler ${key}, which SVG images cannot have here.`)
          if (/url\s*\(\s*['"]?\s*(?!#)/i.test(value) || /@import/i.test(value)) problems.add(`${path} refers to another file in ${key}. An SVG image can only refer to its own parts.`)
        }
      },
      text(value) {
        if (/url\s*\(\s*['"]?\s*(?!#)/i.test(value) || /@import/i.test(value)) problems.add(`${path} refers to another file in a style. An SVG image can only refer to its own parts.`)
      }
    })
  } catch (error) {
    return [`${path} cannot be read as an SVG image: ${error.message}`]
  }
  return [...problems]
}
