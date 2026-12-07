import { JobError } from '../job.js'
import { refuseResourceSetting } from './resources.js'

/**
 * A DocBook job's styles, as data in the DocBook XSL stylesheets' own terms (decision 0028):
 *
 * parameters     { name: value }: parameters of the DocBook XSL stylesheets, such as body.font.master.
 * attributeSets  { name: { property: value } }: XSL-FO properties for their attribute sets, such as
 *                section.title.level1.properties. They are merged with the stylesheets' own.
 * roles          { element: { role: { property: value } } }: XSL-FO properties for each DocBook element with
 *                that role, such as { phrase: { param: { color: '#1F3864' } } }.
 *
 * Sheetfed writes the XSL. Every value is literal text, never an XPath expression or code. Settings that can
 * select additional resources are refused: escaping a value does not prevent a tool from using it as a filename.
 */

// DocBook elements that the DocBook XSL stylesheets print as text inside a line. A role puts an fo:inline around
// them, and an fo:block around the block elements. Other elements, such as list items and table cells, cannot have
// a block around them, so they cannot have roles.
export const INLINE = new Set(['abbrev', 'acronym', 'application', 'citation', 'citetitle', 'code', 'command', 'computeroutput',
  'email', 'emphasis', 'envar', 'filename', 'firstterm', 'foreignphrase', 'function', 'guibutton', 'guiicon', 'guilabel',
  'guimenu', 'guimenuitem', 'guisubmenu', 'hardware', 'keycap', 'keycombo', 'keysym', 'link', 'literal', 'markup',
  'option', 'optional', 'parameter', 'phrase', 'productname', 'prompt', 'property', 'quote', 'replaceable', 'subscript',
  'superscript', 'symbol', 'systemitem', 'tag', 'type', 'uri', 'userinput', 'varname', 'wordasword', 'xref'])
const BLOCK = new Set(['abstract', 'address', 'blockquote', 'caution', 'epigraph', 'example', 'figure', 'formalpara',
  'important', 'informalexample', 'informalfigure', 'informaltable', 'itemizedlist', 'literallayout', 'note',
  'orderedlist', 'para', 'procedure', 'programlisting', 'screen', 'sect1', 'sect2', 'sect3', 'sect4', 'sect5', 'section',
  'sidebar', 'simpara', 'simplelist', 'table', 'tip', 'variablelist', 'warning'])

const NAME = /^[A-Za-z][\w.-]*$/
const PROPERTY = /^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*)*$/
const ROLE = /^[\w.:-]+$/u

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
const escape = (text) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/**
 * Checks the styles' form and resource restrictions, and converts each accepted value to text.
 * @param {object|undefined} styles Declarative job styles.
 * @returns {{parameters: object, attributeSets: object, roles: object}} Validated literal settings.
 */
export function readStyles(styles) {
  if (styles === undefined) return { parameters: {}, attributeSets: {}, roles: {} }
  if (Array.isArray(styles)) {
    throw new JobError('For DocBook, styles must be data: { parameters, attributeSets, roles }. An XSL stylesheet is code, so it cannot be named in the job. Give it with --stylesheet or the stylesheets option.')
  }
  if (!isObject(styles)) throw new JobError('styles must be an object.')
  for (const key of Object.keys(styles)) {
    if (!['parameters', 'attributeSets', 'roles'].includes(key)) throw new JobError(`Unknown field: styles.${key}`)
  }
  const value = (where, value) => {
    if (typeof value === 'number' && Number.isFinite(value)) return String(value)
    if (typeof value === 'boolean') return value ? '1' : '0'
    if (typeof value !== 'string' || value.length > 1000 || /[\p{Cc}\p{Cs}]/u.test(value)) throw new JobError(`${where} must be text, a number or true or false.`)
    return value
  }
  const properties = (where, list) => {
    if (!isObject(list)) throw new JobError(`${where} must be an object of XSL-FO properties.`)
    return Object.fromEntries(Object.entries(list).map(([name, given]) => {
      if (!PROPERTY.test(name)) throw new JobError(`${where} has "${name}", which is not the name of an XSL-FO property.`)
      const literal = value(`${where}.${name}`, given)
      refuseResourceSetting('property', `${where}.${name}`, name, literal)
      return [name, literal]
    }))
  }
  const named = (where, list, read) => {
    if (list === undefined) return {}
    if (!isObject(list)) throw new JobError(`${where} must be an object.`)
    return Object.fromEntries(Object.entries(list).map(([name, given]) => {
      if (!NAME.test(name)) throw new JobError(`${where} has "${name}", which is not a name that the DocBook XSL stylesheets use.`)
      return [name, read(`${where}.${name}`, given)]
    }))
  }
  const roles = {}
  if (styles.roles !== undefined && !isObject(styles.roles)) throw new JobError('styles.roles must be an object.')
  for (const [element, list] of Object.entries(styles.roles ?? {})) {
    if (!INLINE.has(element) && !BLOCK.has(element)) {
      throw new JobError(`styles.roles cannot style <${element}>. Roles can style these elements: ${[...INLINE, ...BLOCK].sort().join(', ')}. Use an XSL stylesheet for others.`)
    }
    if (!isObject(list)) throw new JobError(`styles.roles.${element} must be an object of roles.`)
    roles[element] = Object.fromEntries(Object.entries(list).map(([role, given]) => {
      if (!ROLE.test(role)) throw new JobError(`styles.roles.${element} has "${role}", which is not a role: use letters, numbers, ".", ":", "-" or "_".`)
      return [role, properties(`styles.roles.${element}.${role}`, given)]
    }))
  }
  return {
    /** Converts each parameter before checking whether it can select another resource. */
    parameters: named('styles.parameters', styles.parameters, (where, given) => {
      const literal = value(where, given)
      refuseResourceSetting('parameter', where, where.slice('styles.parameters.'.length), literal)
      return literal
    }),
    attributeSets: named('styles.attributeSets', styles.attributeSets, properties),
    roles
  }
}

// Refuses names that the DocBook XSL stylesheets do not have, or that Sheetfed sets itself, so that a misspelt name
// is not ignored. names is { parameters: Set, attributeSets: Set }.
export function checkNames(styles, names, reserved) {
  const problems = []
  for (const name of Object.keys(styles.parameters)) {
    if (reserved.has(name)) problems.push(`styles.parameters.${name} is set by Sheetfed from the job's page, markings and page numbers.`)
    else if (!names.parameters.has(name)) problems.push(`styles.parameters.${name} is not a parameter of the DocBook XSL stylesheets.`)
  }
  for (const name of Object.keys(styles.attributeSets)) {
    if (!names.attributeSets.has(name)) problems.push(`styles.attributeSets.${name} is not an attribute set of the DocBook XSL stylesheets.`)
  }
  return problems
}

// The parameters and attribute sets, as an XSL stylesheet to import after Sheetfed's default house style.
export function stylesXsl({ parameters, attributeSets }) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<xsl:stylesheet version="1.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform">
${Object.entries(parameters).map(([name, value]) => `  <xsl:param name="${name}">${escape(value)}</xsl:param>`).join('\n')}
${Object.entries(attributeSets).map(([name, list]) => `  <xsl:attribute-set name="${name}">${attributes(list)}</xsl:attribute-set>`).join('\n')}
</xsl:stylesheet>
`
}

// The roles, as templates for Sheetfed's main stylesheet, which imports the DocBook XSL stylesheets: each puts an
// element with those properties around what the imported stylesheets make. Properties of later roles win.
export function roleTemplates(roles) {
  return Object.entries(roles).map(([element, list]) => {
    const has = (role) => `contains(concat(' ', normalize-space(@role), ' '), ' ${role} ')`
    const wrapper = INLINE.has(element) ? 'fo:inline' : 'fo:block'
    const conditions = Object.entries(list).map(([role, properties]) => `<xsl:if test="${has(role)}">${attributes(properties)}</xsl:if>`).join('')
    return `  <xsl:template match="d:${element}[${Object.keys(list).map(has).join(' or ')}]"><${wrapper}>${conditions}<xsl:apply-imports/></${wrapper}></xsl:template>`
  }).join('\n')
}

const attributes = (list) => Object.entries(list).map(([name, value]) => `<xsl:attribute name="${name}">${escape(value)}</xsl:attribute>`).join('')

// Lists the top-level parameters and attribute sets of a stylesheet and every stylesheet it includes or imports, as
// lines of "param name" or "attribute-set name". The source document is the stylesheet.
export const NAMES_XSL = `<?xml version="1.0" encoding="UTF-8"?>
<xsl:stylesheet version="3.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform">
  <xsl:output method="text"/>
  <xsl:template match="/">
    <xsl:param name="depth" select="0"/>
    <xsl:for-each select="*/(xsl:param | xsl:attribute-set)">
      <xsl:value-of select="local-name(), @name" separator=" "/><xsl:text>&#10;</xsl:text>
    </xsl:for-each>
    <xsl:if test="$depth lt 30">
      <xsl:for-each select="*/(xsl:include | xsl:import)">
        <xsl:apply-templates select="doc(resolve-uri(@href, base-uri(.)))"><xsl:with-param name="depth" select="$depth + 1"/></xsl:apply-templates>
      </xsl:for-each>
    </xsl:if>
  </xsl:template>
</xsl:stylesheet>
`

export function readNames(output) {
  const names = { parameters: new Set(), attributeSets: new Set() }
  for (const line of output.split('\n')) {
    const [kind, name] = line.trim().split(' ')
    if (kind === 'param') names.parameters.add(name)
    else if (kind === 'attribute-set') names.attributeSets.add(name)
  }
  return names
}
