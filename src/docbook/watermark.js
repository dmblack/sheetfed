/** @file Built-in DocBook watermark presets and their staged image names. */
import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { checkImage, imageType } from './images.js'

/** The labels accepted by the job contract, mapped to the shipped asset names. */
export const WATERMARK_PRESETS = Object.freeze({
  DRAFT: 'draft',
  SAMPLE: 'sample',
  COPY: 'copy',
  CONFIDENTIAL: 'confidential',
  'DO NOT COPY': 'do-not-copy',
  'DO NOT DISTRIBUTE': 'do-not-distribute'
})

/**
 * Reserves a relative filename that cannot replace a document image or image directory.
 * @param {string} label Validated watermark preset.
 * @param {Iterable<string>} images Document image paths.
 * @returns {string} Filename used by FOP and the layout's resource export.
 */
export function watermarkImageName(label, images) {
  /** Match case-insensitive filesystems and Windows' handling of trailing dots. */
  const occupied = new Set(Array.from(images, (path) => path.split('/')[0].toLowerCase().replace(/\.+$/, '')))
  const prefix = `sheetfed-${WATERMARK_PRESETS[label]}`
  let name = `${prefix}.png`
  for (let number = 2; occupied.has(name); number += 1) name = `${prefix}-${number}.png`
  return name
}

/**
 * Loads the selected PNG from the DocBook tools or Sheetfed's packaged assets.
 * @param {string} label Validated watermark preset.
 * @param {string} stylesheet Path to the tools' DocBook FO stylesheet.
 * @returns {Promise<Buffer>} Watermark bytes ready to stage for FOP.
 */
export async function readWatermark(label, stylesheet) {
  const source = label === 'DRAFT'
    ? join(dirname(stylesheet), '..', 'images', 'draft.png')
    : new URL(`./watermarks/${WATERMARK_PRESETS[label]}.png`, import.meta.url)
  const bytes = await readFile(source).catch((cause) => {
    throw new Error(`Cannot load the ${label} watermark at "${source}": ${cause.message}`, { cause })
  })
  if (imageType(bytes) !== 'image/png' || checkImage(String(source), bytes).length) {
    throw new Error(`The ${label} watermark at "${source}" must be a PNG image.`)
  }
  return bytes
}
