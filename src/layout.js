import { readXml } from './fo.js'

/**
 * Finds where each part of a DocBook document with an id is printed, so that a program can find the part that
 * is printed at a point on a page. It links each piece of text in the finished PDF to the part of the document
 * that it comes from, in three steps, none of which compares the text itself:
 *
 * 1. FOP's laid-out pages have a structure for each page sequence that follows its fo:flow, element by element.
 *    Each piece of laid-out text refers to a place in that structure, so to an element of the XSL-FO, and so to
 *    the nearest element with an id around it. Text with no id around it belongs to the part of the document that
 *    the page sequence prints, such as a chapter, because the DocBook XSL stylesheets put a chapter's id only on
 *    its title, or to the document if the page sequence prints no part of its own, such as the contents. The ids
 *    around that one are found in the document itself.
 * 2. The laid-out text of each page has the same characters, in the same order, as the finished PDF. Each
 *    character is matched to a glyph in the PDF, which says where it is. If any character differs, the layout is
 *    refused, so that a region cannot be given to the wrong part.
 * 3. The glyphs of each piece of text are put together into lines, and the lines of each id on each page into a
 *    region.
 *
 * fo            The XSL-FO that FOP was given.
 * intermediate  FOP's laid-out pages, in its intermediate format.
 * printed       The finished PDF, from readPdf.
 * ids           The ids that may be given: those of the document itself.
 * parents       Map from each id in the document, including those Sheetfed added, to the nearest id around it.
 * components    The ids of the parts of the document that start new page sequences.
 *
 * Returns { regions, structure, glyphs, fonts, images, problems }. regions is [{ id, page, x, y, width, height,
 * lines: [{ x, y, width, height }] }], in points from the top left of the page, with pages numbered from 1. Text in
 * headers and footers, and text without an id around it, has no region. structure is { [place]: id }: for each place
 * in FOP's structure that text or an image in FOP's laid-out pages refers to with foi:struct-ref, the nearest of the
 * document's ids around it. glyphs is [[[[x, advance] or null]]]: for each page, for each text element of FOP's
 * laid-out page, in order, for each character of its text, where its glyph is printed in the finished PDF, in
 * millipoints, in the text element's own coordinates, as its x is. White space is null. fonts is the fonts that text
 * is printed in, as FOP names them, such as "Liberation Serif,italic,400", and images the images on the pages, by the
 * paths FOP gives.
 * This is a guard rail, not a guarantee.
 */
export function readRegions({ fo, intermediate, printed, ids, parents, components }) {
  const flows = readFlows(fo, parents, components)
  // The document's ids around each id, nearest first, including itself.
  const around = new Map()
  const idsAround = (id) => {
    if (!around.has(id)) around.set(id, [...(ids.has(id) ? [id] : []), ...(parents.get(id) ? idsAround(parents.get(id)) : [])])
    return around.get(id)
  }
  const { structures, pages } = readIntermediate(intermediate)
  if (flows.length !== structures.length) throw new Error(`FOP laid out ${structures.length} page sequences, but the XSL-FO has ${flows.length}.`)
  const owners = new Map() // each place in the structure => the nearest id around it, or null
  flows.forEach((flow, index) => linkStructure(flow, structures[index], owners))
  if (pages.length !== printed.pages.length) throw new Error(`FOP laid out ${pages.length} pages but the PDF has ${printed.pages.length}.`)

  const problems = []
  const runs = new Map() // `${page} ${id}` => { id, page, boxes }
  const add = (page, ref, box) => {
    const nearest = owners.get(ref)
    for (const id of nearest ? idsAround(nearest) : []) {
      const key = `${page} ${id}`
      if (!runs.has(key)) runs.set(key, { id, page, boxes: [] })
      runs.get(key).boxes.push(box)
    }
  }
  const glyphs = pages.map(({ texts }) => texts.map(() => []))
  pages.forEach(({ texts, images }, page) => {
    // Images are where FOP laid them out, from the top of the page. Boxes are from the bottom, as in the PDF.
    const { height } = printed.pages[page]
    for (const { ref, box: [left, top, right, bottom] } of images) if (ref !== null) add(page, ref, [left, height - bottom, right, height - top])
    const printedGlyphs = []
    for (const item of printed.readText(page)) {
      for (const { character, box, start, end } of item.cells()) {
        for (const one of character) if (!/\s/u.test(one)) printedGlyphs.push({ character: one, box, start, end })
      }
    }
    let at = 0
    for (const [index, { ref, text, matrix }] of texts.entries()) {
      let box = null
      const positions = glyphs[page][index]
      // From the PDF's points, up from the bottom of the page, to the text's own millipoints.
      const local = ([x, y]) => inverse(matrix, x * 1000, (height - y) * 1000)
      for (const character of text) {
        if (/\s/u.test(character)) {
          positions.push(null)
          continue
        }
        const glyph = printedGlyphs[at++]
        if (glyph?.character !== character) {
          problems.push(`page ${page + 1} of the PDF does not have the same text as FOP's laid-out page, at "${text.trim().slice(0, 40)}"`)
          return
        }
        const [start, end] = [local(glyph.start), local(glyph.end)]
        positions.push([Math.round(start[0]), Math.round(end[0] - start[0])])
        box = box ? [Math.min(box[0], glyph.box[0]), Math.min(box[1], glyph.box[1]), Math.max(box[2], glyph.box[2]), Math.max(box[3], glyph.box[3])] : glyph.box
      }
      if (box && ref !== null) add(page, ref, box)
    }
    if (at !== printedGlyphs.length) problems.push(`page ${page + 1} of the PDF has text that FOP's laid-out page does not have`)
  })

  const round = (value) => Math.round(value * 100) / 100
  const regions = [...runs.values()].map(({ id, page, boxes }) => {
    const { height } = printed.pages[page]
    // Pieces of text that share most of their height are on the same line.
    const lines = []
    for (const box of [...boxes].sort((one, two) => two[3] - one[3] || one[0] - two[0])) {
      const line = lines.find((other) => Math.min(other[3], box[3]) - Math.max(other[1], box[1]) >= 0.5 * Math.min(other[3] - other[1], box[3] - box[1]))
      if (line) [line[0], line[1], line[2], line[3]] = [Math.min(line[0], box[0]), Math.min(line[1], box[1]), Math.max(line[2], box[2]), Math.max(line[3], box[3])]
      else lines.push([...box])
    }
    const area = ([left, bottom, right, top]) => ({ x: round(left), y: round(height - top), width: round(right - left), height: round(top - bottom) })
    const all = lines.reduce((one, two) => [Math.min(one[0], two[0]), Math.min(one[1], two[1]), Math.max(one[2], two[2]), Math.max(one[3], two[3])])
    return { id, page: page + 1, ...area(all), lines: lines.map(area) }
  })
  const structure = {}
  for (const [place, nearest] of owners) {
    const [id] = nearest ? idsAround(nearest) : []
    if (id !== undefined) structure[place] = id
  }
  const fonts = new Set(pages.flatMap(({ texts }) => texts.filter(({ text }) => /\S/u.test(text)).map(({ font }) => font)))
  return { regions, structure, glyphs, fonts, images: new Set(pages.flatMap(({ images }) => images.map(({ href }) => href))), problems }
}

// The element tree of each fo:flow in the XSL-FO. Each element has the id of the nearest element around it with
// one of the document's ids, or of the part that its page sequence prints: the first part in the flow. A page
// sequence without a part of its own, such as the contents, belongs to the document.
function readFlows(fo, parents, components) {
  const flows = []
  const stack = []
  let part = null
  readXml(fo, {
    open(name, attributes) {
      const parent = stack.at(-1) ?? null
      if (!parent && name !== 'fo:flow') return stack.push(null)
      const own = parents.has(attributes.id) ? attributes.id : null
      const node = { name, nearest: own ?? parent?.nearest ?? null, children: [] }
      if (parent) parent.children.push(node)
      else {
        flows.push(node)
        part = null
      }
      if (own !== null && part === null && components.has(own)) part = flows.at(-1).part = own
      stack.push(node)
    },
    close() { stack.pop() }
  })
  const fill = (node, part) => {
    node.nearest ??= part
    for (const child of node.children) fill(child, part)
  }
  const document = components.values().next().value ?? null
  for (const flow of flows) fill(flow, flow.part ?? document)
  return flows
}

// The structure of each fo:flow in FOP's laid-out pages, and the text and images of each page:
// [{ texts: [{ ref, text, matrix, font }], images: [{ ref, box, href }] }]. ref is the place in the structure that
// the text or image belongs to, or null for text that belongs to none, such as leader dots. matrix is the transform
// from the text's own coordinates to the page's, and font is the font it is printed in, as FOP names it. box is
// [left, top, right, bottom], in points from the top left of the page.
function readIntermediate(intermediate) {
  const structures = []
  const pages = []
  const stack = []
  const transforms = []
  let structure = false
  let text = null
  // FOP writes only the parts of the font that change.
  const font = { family: '', style: 'normal', weight: '400' }
  readXml(intermediate, {
    open(name, attributes) {
      if (name === 'page' || name === 'viewport' || name === 'g') {
        transforms.push(combine(transforms.at(-1) ?? IDENTITY, readTransform(attributes.transform ?? '')))
      }
      if (name === 'structure-tree') structure = true
      else if (structure) {
        const parent = stack.at(-1) ?? null
        if (!parent && name !== 'fo:flow') return stack.push(null)
        const node = { name, id: attributes['foi:struct-id'] ?? null, children: [] }
        if (parent) parent.children.push(node)
        else structures.push(node)
        stack.push(node)
      } else if (name === 'page') pages.push({ texts: [], images: [] })
      else if (name === 'font') {
        for (const key of ['family', 'style', 'weight']) if (attributes[key] !== undefined) font[key] = attributes[key]
      } else if (name === 'text') {
        text = { ref: attributes['foi:struct-ref'] ?? null, text: '', matrix: transforms.at(-1) ?? IDENTITY, font: `${font.family},${font.style},${font.weight}` }
        pages.at(-1)?.texts.push(text)
      } else if (name === 'image' || name === 'foreign-object') {
        const [x, y, width, height] = ['x', 'y', 'width', 'height'].map((key) => Number(attributes[key] ?? 0))
        const corners = [[x, y], [x + width, y], [x, y + height], [x + width, y + height]].map(([across, down]) => point(transforms.at(-1), across, down))
        const xs = corners.map(([across]) => across / 1000)
        const ys = corners.map(([, down]) => down / 1000)
        pages.at(-1)?.images.push({ ref: attributes['foi:struct-ref'] ?? null, box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)], href: attributes['xlink:href'] ?? null })
      }
    },
    text(value) { if (text) text.text += value },
    close(name) {
      if (name === 'page' || name === 'viewport' || name === 'g') transforms.pop()
      if (name === 'structure-tree') structure = false
      else if (structure) stack.pop()
      else if (name === 'text') text = null
    }
  })
  return { structures, pages }
}

// Gives each place in the structure the nearest id of the XSL-FO element it belongs to. The structure has each element
// of the XSL-FO in order, except those that print nothing, such as markers, leaders and table columns.
function linkStructure(element, structure, owners) {
  if (structure.id !== null) owners.set(structure.id, element.nearest)
  let at = 0
  for (const child of structure.children) {
    if (child.name === 'marked-content') {
      if (child.id !== null) owners.set(child.id, element.nearest)
      continue
    }
    while (at < element.children.length && element.children[at].name !== child.name) at += 1
    if (at === element.children.length) throw new Error(`FOP's laid-out structure has a ${child.name} that the XSL-FO does not have.`)
    linkStructure(element.children[at++], child, owners)
  }
}

// FOP's transforms are those of SVG, as [a, b, c, d, e, f], in millipoints.
const IDENTITY = [1, 0, 0, 1, 0, 0]
const combine = ([a, b, c, d, e, f], [A, B, C, D, E, F]) => [a * A + c * B, b * A + d * B, a * C + c * D, b * C + d * D, a * E + c * F + e, b * E + d * F + f]
const point = ([a, b, c, d, e, f], x, y) => [a * x + c * y + e, b * x + d * y + f]
const inverse = ([a, b, c, d, e, f], x, y) => {
  const determinant = a * d - b * c
  return [(d * (x - e) - c * (y - f)) / determinant, (a * (y - f) - b * (x - e)) / determinant]
}

function readTransform(text) {
  let matrix = IDENTITY
  for (const [, kind, list] of text.matchAll(/(\w+)\s*\(([^)]*)\)/g)) {
    const values = list.trim().split(/[\s,]+/).map(Number)
    const radians = ((values[0] ?? 0) * Math.PI) / 180
    const own = {
      translate: () => [1, 0, 0, 1, values[0], values[1] ?? 0],
      scale: () => [values[0], 0, 0, values[1] ?? values[0], 0, 0],
      rotate: () => [Math.cos(radians), Math.sin(radians), -Math.sin(radians), Math.cos(radians), 0, 0],
      matrix: () => values
    }[kind]
    if (!own || own().length !== 6 || own().some((value) => !Number.isFinite(value))) throw new Error(`FOP's laid-out pages have a transform that Sheetfed cannot read: ${text}`)
    matrix = combine(matrix, own())
  }
  return matrix
}
