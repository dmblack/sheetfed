/**
 * @file Refuses resource-loading job styles and checks the graphics passed to FOP.
 * These checks cover Sheetfed's declarative interface, not executable caller stylesheets.
 */
import { readXml } from '../fo.js'
import { JobError, refuseAll } from '../job.js'

/** DocBook XSL settings that select external resources or enable additional file output. */
const RESOURCE_PARAMETERS = new Set([
  'admon.graphics', 'admon.graphics.path', 'admon.graphics.extension',
  'base.dir', 'bibliography.collection',
  'callout.graphics', 'callout.graphics.path', 'callout.graphics.extension',
  'collect.xref.targets', 'draft.watermark.image', 'glossary.collection',
  'graphic.default.extension', 'highlight.source', 'highlight.xslthl.config',
  'img.src.path', 'keep.relative.image.uris', 'l10n.xml', 'local.l10n.xml',
  'target.database.document', 'targets.filename', 'textinsert.extension', 'use.extensions'
])

/** FO properties and colour functions that can cause a formatter to open another resource. */
const RESOURCE_PROPERTIES = new Set(['background', 'background-image', 'src'])
const RESOURCE_FUNCTION = /\b(?:url|rgb-icc|rgb-named-color)\s*\(/i

/** FO colour and shorthand properties parse resource functions; descriptions and identifiers do not. */
const RESOURCE_VALUE_PROPERTY = /(?:^|[-.])(?:color|border|background)(?:$|[-.])/

/** Inline foreign graphics must be static and contain no text that the PDF comparison cannot check. */
const UNSUPPORTED_FOREIGN = new Set(['script', 'foreignObject', 'iframe', 'handler', 'listener', 'text', 'tspan', 'textPath', 'tref'])

/** SVG presentation attributes whose values can refer to paint servers, images or styles. */
const GRAPHIC_STYLE_ATTRIBUTES = new Set(['style', 'fill', 'stroke', 'filter', 'clip-path', 'mask', 'cursor', 'marker', 'marker-start', 'marker-mid', 'marker-end', 'color-profile'])

/**
 * Finds imports and URL paint references that could load another file from an inline graphic style.
 * Local fragment references stay within the graphic. This has the same CSS limits as the SVG file checks.
 * @param {string} value Decoded style text or attribute value.
 * @returns {boolean} Whether the style requests an external resource.
 */
function loadsGraphicResource(value) {
  return /@import/i.test(value) || [...value.matchAll(/\burl\s*\(\s*(?:(["'])(.*?)\1|([^"']*?))\s*\)/gi)]
    .some(([, , quoted, raw]) => !(quoted ?? raw).trim().startsWith('#'))
}

/**
 * Refuses a declarative setting that can select resources instead of describing appearance.
 * Values have already been converted to literal text by readStyles.
 * @param {'parameter'|'property'} kind Kind of setting to check.
 * @param {string} where Setting's full name in the job, for the refusal message.
 * @param {string} name DocBook parameter or FO property name.
 * @param {string} value Literal value of the setting.
 * @returns {void}
 */
export function refuseResourceSetting(kind, where, name, value) {
  const resource = kind === 'parameter' ? RESOURCE_PARAMETERS.has(name) : RESOURCE_PROPERTIES.has(name)
  if (resource || RESOURCE_FUNCTION.test(value)) {
    throw new JobError(`${where} can load or write additional resources and cannot be set in job styles. Use document images or a trusted caller-supplied XSL stylesheet.`)
  }
}

/**
 * Checks generated FO before FOP can open its resources. Allows staged document images and
 * the managed watermark on page body backgrounds. Hyperlink destinations are not fetched by FOP.
 * @param {string} fo Generated XSL-FO, before layout.
 * @param {Iterable<string>} images Paths of the images staged from the document.
 * @param {string} base File URL of the staged document folder, ending with a slash.
 * @param {string} [watermarkImage] Safe relative filename reserved for the managed watermark.
 * @returns {Set<string>} Names of page masters that use the managed watermark.
 */
export function checkFoResources(fo, images, base, watermarkImage) {
  const allowed = new Set([...images].map((path) => new URL(path, base).href))
  const watermarkUrl = watermarkImage && new URL(watermarkImage, base).href
  const watermarkMasters = new Set()
  const problems = new Set()
  const contexts = []
  readXml(fo, {
    /** Checks each resource-bearing attribute while allowing ordinary hyperlink destinations. */
    open(name, attributes) {
      const element = name.replace(/^.*:/, '')
      const parent = contexts.at(-1)
      const inForeign = element === 'instream-foreign-object' || parent?.foreign === true
      const master = name === 'fo:simple-page-master' && !inForeign ? attributes['master-name'] : undefined
      contexts.push({ foreign: inForeign, style: inForeign && element === 'style', master })
      if (inForeign && UNSUPPORTED_FOREIGN.has(element)) problems.add(`<${name}> is not supported in an inline graphic. Supply a checked image file instead.`)
      for (const [attribute, value] of Object.entries(attributes)) {
        const local = attribute.replace(/^.*:/, '')
        /** Foreign graphics may use their own fragments or embedded raster bytes, without opening another file. */
        if (inForeign && ((local === 'href' && !/^#|^data:image\/(?:png|jpeg|gif);/i.test(value.trim()))
          || /^on/i.test(local) || (GRAPHIC_STYLE_ATTRIBUTES.has(local) && loadsGraphicResource(value)))) {
          problems.add(`<${name}> ${attribute}="${value}" can load another resource or run code in an inline graphic.`)
        }
        if (attribute === 'xml:base') problems.add(`<${name}> has xml:base, which changes how image resources resolve.`)
        if (local === 'src' || local === 'background-image') {
          if (local === 'background-image' && value.trim() === 'none') continue
          const wrapped = /^url\(\s*(?:(["'])(.*?)\1|([^"']*?))\s*\)$/i.exec(value.trim())
          const path = wrapped ? wrapped[2] ?? wrapped[3] : value.trim()
          let permitted = false
          try {
            const url = new URL(path, base).href
            permitted = allowed.has(url)
            if (url === watermarkUrl && parent?.master && name === 'fo:region-body' && local === 'background-image') {
              watermarkMasters.add(parent.master)
              permitted = true
            }
          } catch { /* An invalid URL is refused below. */ }
          if (!permitted) problems.add(`<${name}> ${attribute}="${value}" is not an image supplied by the document.`)
        } else if (RESOURCE_VALUE_PROPERTY.test(local) && RESOURCE_FUNCTION.test(value)) {
          problems.add(`<${name}> ${attribute}="${value}" uses a resource-loading function that is not supported here.`)
        }
      }
    },
    /** Styles in inline graphics cannot import files or reference external paint resources. */
    text(value) {
      if (contexts.at(-1)?.style && loadsGraphicResource(value)) problems.add('An inline graphic style loads another resource.')
    },
    /** Restores the containing graphic context when an element ends. */
    close() {
      contexts.pop()
    }
  })
  refuseAll('The XSL-FO refers to resources that are not supplied document images', [...problems])
  return watermarkMasters
}
