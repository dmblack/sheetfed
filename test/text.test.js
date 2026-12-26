// Checks that the finished PDF is compared with the text that should be printed. The first tests use made-up
// PDF text. The rest damage real PDFs from Chromium on purpose, to show that the damage is found.
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { deflateSync, inflateSync } from 'node:zlib'
import { after, before, test } from 'node:test'
import { chromium } from '../src/chromium.js'
import { publish } from '../src/publish.js'
import { findMissingText } from '../src/text.js'

let blocks = 0
const drawn = (text, mcid = null, extra = {}) => ({ text, mcid, stream: null, clipped: true, unknown: false, block: (blocks += 1), ...extra })
const printed = (pages, structure = []) => ({
  pages: pages.map(() => ({ width: 595, height: 842 })), readText: (page) => pages[page], readStructure: () => structure
})
const piece = (...parts) => ({ type: 'NonStruct', parts: parts.map(([page, mcid, stream = null]) => [page, mcid, stream]) })
const find = (expected, pages, structure) => findMissingText(expected.map(([text, ...flags]) => ['p', text, flags]), printed(pages, structure))

test('text that continues on the next page matches, whatever its spaces, hyphens and case', () => {
  const pages = [[drawn('HELLO WON-', 0)], [drawn('DERFUL WORLD', 0)]]
  assert.deepEqual(find([['Hello wonder­ful world']], pages, [piece([0, 0], [1, 0])]), [])
})

test('missing text is refused, with the page it should follow', () => {
  const pages = [[drawn('First', 0)], [drawn('Third', 0)]]
  const problems = find([['First'], ['Second'], ['Third']], pages, [piece([0, 0]), piece([1, 0])])
  assert.deepEqual(problems, ['<p> "Second" is missing. It should be on or after page 1'])
})

test('text that is lost from part of a piece is refused', () => {
  const pages = [[drawn('The quick brown', 0)], [drawn('jumps over the lazy dog', 0)]]
  const problems = find([['The quick brown fox jumps over the lazy dog']], pages, [piece([0, 0], [1, 0])])
  assert.match(problems.join(), /"The quick brown fox jumps over the lazy dog" is missing/)
})

test('one copy of text that is used many times can be found missing', () => {
  const copies = (count) => Array.from({ length: count }, (_, index) => drawn('Not applicable.', index))
  const structure = Array.from({ length: 3 }, (_, index) => piece([0, index]))
  assert.deepEqual(find([['Not applicable.'], ['Not applicable.'], ['Not applicable.']], [copies(3)], structure), [])
  assert.equal(find([['Not applicable.'], ['Not applicable.'], ['Not applicable.']], [copies(2)], structure.slice(0, 2)).length, 1)
})

test('repeated text is refused, except in table headers and footers', () => {
  const pages = [[drawn('Name', 0)], [drawn('Name', 0)]]
  const structure = [piece([0, 0], [1, 0])]
  assert.match(find([['Name']], pages, structure).join(), /"Name" is printed 2 times \(starting on page 1\)/)
  assert.deepEqual(find([['Name', 'repeats']], pages, structure), [])
  const twice = [[drawn('One line. Another line.', 0)], [drawn('Another line.', 0)]]
  assert.match(find([['One line. Another line.']], twice, structure).join(), /printed more than once, or with extra text: "anotherline\."/)
})

test('text with parts printed twice is refused', () => {
  const pages = [[drawn('OOnnee ttwwoo tthhrreeee', 0)]]
  assert.match(find([['One two three']], pages, [piece([0, 0])]).join(), /"One two three" is printed with parts repeated, or with extra text \(starting on page 1\)/)
})

test('text that Chromium printed as an image is refused with the reason', () => {
  assert.match(find([['Filtered', 'image']], [[]], []).join(), /"Filtered" is printed as an image, because it uses a CSS filter or reflection/)
  assert.deepEqual(find([['Filtered', 'image']], [[drawn('Filtered', 0)]], [piece([0, 0])]), [])
  assert.deepEqual(find([['Filtered', 'image', 'optional']], [[]], []), [])
})

test('shadows, strokes and emphasis marks are allowed only for text that has them', () => {
  const shadowed = [[drawn('Shadow', 0), drawn('Shadow', 0), drawn('Next line', 0), drawn('Next line', 0)]]
  assert.deepEqual(find([['Shadow Next line', 'effects', 'copies:1']], shadowed, [piece([0, 0])]), [])
  assert.equal(find([['Shadow Next line']], shadowed, [piece([0, 0])]).length, 1)
  // Lines that are the same keep one text object for each copy.
  const same = [[drawn('ha ha', 0), drawn('ha ha', 0), drawn('ha ha', 0), drawn('ha ha', 0)]]
  assert.deepEqual(find([['ha ha ha ha', 'effects', 'copies:1']], same, [piece([0, 0])]), [])
  assert.equal(find([['ha ha ha ha', 'effects', 'copies:3']], same, [piece([0, 0])]).length, 1)
  const marked = [[drawn('Emphasis', 0), drawn('●●●●●●●●', 0)], [drawn('Custom', 0), drawn('xxxxxx', 0)]]
  const structure = [piece([0, 0]), piece([1, 0])]
  assert.deepEqual(find([['Emphasis', 'effects', 'copies:0'], ['Custom', 'effects', 'copies:0', 'marks:x']], marked, structure), [])
  assert.equal(find([['Emphasis'], ['Custom']], marked, structure).length, 2)
})

test('text that may be hidden can be missing', () => {
  assert.deepEqual(find([['Shown'], ['Hidden', 'optional']], [[drawn('Shown', 0)]], [piece([0, 0])]), [])
})

test('the order of characters in a piece does not matter, because some scripts are drawn in a different order', () => {
  assert.deepEqual(find([['שלום עולם']], [[drawn('םלוע םולש', 0)]], [piece([0, 0])]), [])
  assert.equal(find([['שלום עולם']], [[drawn('םלוע', 0)]], [piece([0, 0])]).length, 1)
})

test('text without a link can match, but not text in the margins or list numbers', () => {
  const pages = [[drawn('Linked', 0), drawn('Hidden from'), drawn(' screen readers'), drawn('UNOFFICIAL', null, { clipped: false })]]
  assert.deepEqual(find([['Linked'], ['Hidden from screen readers']], pages, [piece([0, 0])]), [])
  assert.match(find([['UNOFFICIAL']], pages, [piece([0, 0])]).join(), /"UNOFFICIAL" is missing/)
  const label = [[drawn('1.', 0), drawn('Item', 1)]]
  assert.match(find([['1.'], ['Item']], label, [{ type: 'Lbl', parts: [[0, 0, null]] }, piece([0, 1])]).join(), /"1\." is missing/)
})

test('text in a form with its own links matches', () => {
  const pages = [[drawn('Faint', 0, { stream: 8 }), drawn('Plain', 0)]]
  assert.deepEqual(find([['Faint'], ['Plain']], pages, [piece([0, 0, 8]), piece([0, 0])]), [])
})

test('a PDF without links is checked in runs of text', () => {
  const pages = [[drawn('First'), drawn(' paragraph')], [drawn('Second')]]
  assert.deepEqual(findMissingText([['p', 'First paragraph', []], ['p', 'Second', []]], { ...printed(pages), readStructure: () => null }), [])
})

test('text whose characters cannot be identified is refused, because it cannot be checked', () => {
  const problems = find([['Text']], [[drawn('T�xt', 0, { unknown: true })]], [piece([0, 0])])
  assert.match(problems.join(), /page 1 uses a font that does not say which characters it shows/)
})

// Damages real PDFs from Chromium.
let root
before(() => {
  assert.ok(process.env.BROWSER, 'Set BROWSER to a Chromium executable.')
  root = mkdtempSync(join(tmpdir(), 'sheetfed-test-'))
})
after(() => root && rmSync(root, { recursive: true, force: true }))

const html = (body) => `<!doctype html><meta charset="utf-8"><title>T</title>${body}`
const job = (body) => {
  writeFileSync(join(root, 'document.html'), html(body))
  return { document: 'document.html', target: { type: 'pdf' }, page: { margins: '20mm' } }
}
const words = (count, start = 0) => Array.from({ length: count }, (_, index) => `W${start + index}`).join(' ')
const body = Array.from({ length: 60 }, (_, index) => `<p>Paragraph ${index}: ${words(12, index * 12)}</p>`).join('')

// Returns a browser whose PDFs are changed. edit receives each page's content and its page number.
function damaging(edit) {
  const open = chromium(process.env.BROWSER)
  return async () => {
    const connection = await open()
    return {
      ...connection,
      send: async (method, params, session) => {
        const result = await connection.send(method, params, session)
        if (method !== 'Page.printToPDF') return result
        return { ...result, data: editPages(Buffer.from(result.data, 'base64'), edit).toString('base64') }
      }
    }
  }
}

// Rewrites the content of each page, and the index, of a PDF from Chromium.
function editPages(pdf, edit) {
  const text = pdf.toString('latin1')
  const starts = [...text.matchAll(/(?<=^|\n)(\d+) 0 obj\b/g)]
  const header = text.slice(0, starts[0].index)
  const objects = new Map(starts.map((match) => [Number(match[1]), text.slice(match.index, text.indexOf('endobj', match.index) + 6)]))
  const contents = [...text.matchAll(/\/Type \/Page\b[^]*?\/Contents (\d+) 0 R/g)].map((match) => Number(match[1]))
  contents.forEach((number, page) => {
    const source = objects.get(number)
    const stream = />>\s*stream\r?\n/.exec(source)
    const length = Number(/\/Length (\d+)/.exec(source)[1])
    const start = stream.index + stream[0].length
    const content = inflateSync(Buffer.from(source.slice(start, start + length), 'latin1')).toString('latin1')
    const changed = deflateSync(Buffer.from(edit(content, page), 'latin1')).toString('latin1')
    objects.set(number, `${number} 0 obj\n<</Filter /FlateDecode\n/Length ${changed.length}>> stream\n${changed}\nendstream\nendobj`)
  })
  let output = header
  const offsets = []
  for (const [number, source] of [...objects].sort(([a], [b]) => a - b)) {
    offsets[number] = output.length
    output += `${source}\n`
  }
  const trailer = /trailer\s*(<<[^]*?>>)\s*startxref/.exec(text)[1].replace(/\/Prev \d+/, '').replace(/\/Size \d+/, `/Size ${offsets.length}`)
  const entries = Array.from(offsets, (offset) => (offset === undefined ? '0000000000 65535 f \n' : `${String(offset).padStart(10, '0')} 00000 n \n`))
  output += `xref\n0 ${offsets.length}\n${entries.join('')}trailer\n${trailer}\nstartxref\n${output.length}\n%%EOF\n`
  return Buffer.from(output, 'latin1')
}

const run = (input, edit) => publish(input, { browser: damaging(edit), root, policies: [] })

// Changes each command that draws text in one piece of marked content on one page, including marked content
// inside it, or each line if unit is LINE. Counts the changes, to show that the damage was done.
function changeText(onPage, mcid, change, unit = /(<[0-9A-Fa-f]*>|\[[^\]]*\]) T[jJ]\n/g) {
  const edit = (content, page) => {
    if (page !== onPage) return content
    const start = content.indexOf(`<</MCID ${mcid} >>BDC`)
    if (start < 0) return content
    let depth = 0
    let end = start
    for (const match of content.slice(start).matchAll(/\b(BDC|BMC|EMC)\b/g)) {
      depth += match[1] === 'EMC' ? -1 : 1
      if (depth === 0) {
        end = start + match.index
        break
      }
    }
    const block = content.slice(start, end).replace(unit, (command) => {
      edit.changes += 1
      return change(command)
    })
    return content.slice(0, start) + block + content.slice(end)
  }
  edit.changes = 0
  return edit
}

test('a PDF that is rewritten without changes is published', async () => {
  const pdf = await run(job(body), (content) => content)
  assert.ok(pdf.length > 1000)
})

/** Checks that adding zero-byte hexadecimal strings does not affect publication of the surrounding glyphs. */
test('empty hexadecimal strings in a PDF text array are accepted', async () => {
  /** Wraps a text-showing operand in a TJ array with empty strings and preserves its positioning. */
  const addEmptyStrings = changeText(0, 0, (command) => {
    const operand = command.slice(0, -4)
    const items = operand.startsWith('[') ? operand.slice(1, -1) : operand
    return `[<> ${items} < >] TJ\n`
  })
  await run(job('<p>Text with empty strings.</p>'), addEmptyStrings)
  assert.ok(addEmptyStrings.changes > 0)
})

test('text removed from the finished PDF is refused', async () => {
  const remove = changeText(1, 3, () => '')
  await assert.rejects(run(job(body), remove), /Some text in the finished PDF is missing, repeated, cut off, printed over other text or cannot be checked:[^]*<p> "Paragraph \d+: [^"]*" is missing\. It should be on or after page 2[^]*\nChromium can lose or repeat text where pages break/)
  assert.ok(remove.changes > 0)
})

test('text removed from a paragraph that continues on the next page is refused', async () => {
  const remove = changeText(1, 0, () => '')
  await assert.rejects(run(job(`<p>${words(3000)}</p>`), remove), /<p> "W0 W1 W2[^"]*" is missing/)
  assert.ok(remove.changes > 0)
})

const LINE = /BT\n[^]*?ET\n/g

test('text printed twice in the finished PDF is refused', async () => {
  const lines = changeText(0, 2, (line) => line + line, LINE)
  await assert.rejects(run(job(body), lines), /<p> "Paragraph \d+: [^"]*" is printed 2 times \(starting on page 1\)/)
  assert.equal(lines.changes, 1)
  const parts = changeText(0, 2, (command) => command + command)
  await assert.rejects(run(job(body), parts), /<p> "Paragraph \d+: [^"]*" is printed with parts repeated, or with extra text \(starting on page 1\)/)
  assert.ok(parts.changes > 1)
})

test('text moved out of what the page shows is refused', async () => {
  const away = changeText(0, 2, (command) => command.replace(/(-?[\d.]+) Tm$/, (_, y) => `${Number(y) + 5000} Tm`), /1 0 0 -1 -?[\d.]+ -?[\d.]+ Tm/gm)
  await assert.rejects(run(job(body), away), /<p> "Paragraph \d+: [^"]*" is printed on page 1, but outside the part of the page that is shown/)
  assert.ok(away.changes > 0)
})

test('text that Chromium cuts where pages break is refused', async () => {
  const lead = `<p style="height:880px;margin:0">${words(10)}</p>`
  await assert.rejects(run(job(`${lead}<div style="display:inline-block">${words(3000, 10)}</div>`), (content) => content),
    /<div> "W10 W11[^"]*" is cut off at the bottom of page \d+[^]*\nChromium cuts content that it cannot split where pages break/)
  const moved = `<p style="margin:0 0 30px">${words(10)}</p><h2 style="break-before:page;margin-top:-20px">Heading</h2><p>${words(40, 10)}</p>`
  await assert.rejects(run(job(moved), (content) => content), /<h2> "Heading" is cut off at the bottom of page 1/)
})

test('text printed over other text is refused', async () => {
  // The lines are half a line apart, which the content check allows.
  const overflow = `<body style="margin:0;font:16px/1.4 serif"><p style="height:880px;margin:0">${words(10)}</p>`
    + `<div style="height:40px">${words(3000, 10)}</div><p>${words(50, 3010)}</p>`
  await assert.rejects(run(job(overflow), (content) => content), /<p> "W3010 W3011[^"]*" is printed over <div> "W10 W11[^"]*" on page 2/)
})

test('text in the finished PDF that cannot be identified is refused', async () => {
  // Replaces every character map, so that no character can be identified.
  const unmapped = (content) => content.replace(/<([0-9A-F]{4})+>/g, (all) => `<${'FFFF'.repeat((all.length - 2) / 4)}>`)
  await assert.rejects(run(job(body), unmapped), /uses a font that does not say which characters it shows/)
})

// Each of these lays out or draws text in a different way. None of it should be refused.
const difficult = {
  scripts: '<p dir="rtl" lang="he">שלום עולם, זהו טקסט בעברית.</p><p dir="rtl" lang="ar">مرحبا بالعالم هذا نص عربي</p>'
    + '<p>Mixed English עברית and العربية text.</p><p lang="hi">हिन्दी में कुछ पाठ। क्षत्रिय प्रार्थना</p><p lang="ta">தமிழ் உரை</p>'
    + '<p lang="th">ภาษาไทยเป็นภาษาที่สวยงาม</p><p>Symbols © ™ → ≤ ∑ and é café Ǆ ﬁ</p>',
  case: '<p style="text-transform:uppercase">straße and istanbul</p><p style="text-transform:capitalize">each word here</p>'
    + '<p style="font-variant:small-caps">Small Caps Text</p><p style="text-transform:lowercase">LOWER</p>',
  breaking: '<p lang="en" style="hyphens:auto;width:120px">Extraordinarily incomprehensible internationalization characteristically</p>'
    + '<p style="width:80px">soft­hyphen­ated wordy­words­here</p><p>Line<br>break, x<wbr>y</p><pre>  pre   formatted\n\ttext  </pre>'
    + '<p>non&nbsp;breaking&nbsp;space and zero​width‍joiner</p>',
  styled: '<style>.dc::first-letter{font-size:3em;float:left} .fl::first-line{font-weight:bold} .q::before{content:"Note: "}'
    + ' a.u::after{content:" (" attr(href) ")"}</style><p class="dc">Drop cap paragraph here.</p>'
    + `<p class="fl">First line styled paragraph. ${words(30)}</p><p class="q">Generated around</p>`
    + '<p><a class="u" href="https://example.invalid/x">https://example.invalid/x</a></p><p><q>Quoted</q></p><ol><li>One<li>Two</ol>'
    + '<p>Text with <b>bold</b>, <i>italic</i>, <sup>sup</sup>, <span style="letter-spacing:5px">spaced</span>, <a href="#x">link</a>.</p>',
  layout: `<div style="columns:2"><p>${words(400)}</p></div><div style="display:flex;flex-direction:row-reverse"><span>Flex A</span>`
    + '<span style="order:-1">Flex B</span></div><div style="display:grid;grid-template-columns:1fr 1fr"><div style="grid-column:2">Grid second</div>'
    + '<div style="grid-column:1;grid-row:1">Grid first</div></div><p style="float:right;width:100px">Float text</p><p>Next to float</p>'
    + '<div style="position:relative;height:40px"><span style="position:absolute;top:0;right:0">Absolute</span></div>',
  hidden: '<p aria-hidden="true">Hidden from screen readers</p><p role="presentation">Presentation</p><p style="visibility:hidden">Invisible</p>'
    + '<span style="position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)">Screen reader only</span>'
    + '<details open><summary>Open summary</summary>Open content</details>',
  drawn: '<label>Label <input value="Input value"></label><button>Button text</button><select><option>Chosen</option></select>'
    + '<svg width="200" height="50"><text x="5" y="30">SVG text here</text></svg><p style="opacity:.5">Half opaque <b>text</b></p>'
    + '<p style="color:rgba(0,0,0,.6)">Translucent colour</p><div style="mix-blend-mode:multiply">Blended</div><div id="host"></div>'
    + '<script>document.getElementById("host").attachShadow({ mode: "open" }).innerHTML = "<p>Shadow text</p>"</script>',
  tables: `<table><caption>Caption</caption><thead><tr><th>Head A<th>Head B</thead><tbody>${Array.from({ length: 80 }, (_, row) =>
    `<tr><td>Cell ${row} a<td>Cell ${row} b ${row % 7 === 0 ? words(30) : ''}`).join('')}</tbody><tfoot><tr><td>Foot A<td>Foot B</tfoot></table>`
    + `<table><tr><td>${words(900)}<td>${words(900, 900)}</table>`,
  effects: '<p style="text-shadow:1px 1px 0 #888">Shadow without blur</p><p style="text-shadow:0 0 4px #888, 1px 1px red">Two shadows</p>'
    + `<p style="width:60px;text-shadow:1px 1px #888">ha ha ha ha ha ha ha ha</p><p style="text-shadow:1px 1px #888">${words(900)}</p>`
    + '<p style="-webkit-text-stroke:1px red">Stroked text</p><p style="-webkit-text-stroke:1px black;-webkit-text-fill-color:transparent">Outline</p>'
    + '<p style="text-emphasis:filled circle">Emphasis marks</p><p style="text-emphasis:\'x\'">Custom marks</p>'
    + '<p style="text-decoration:underline line-through overline">Decorated</p><p style="background:linear-gradient(red,blue);'
    + '-webkit-background-clip:text;color:transparent">Gradient text</p><svg width="300" height="80"><text id="used" x="5" y="20">Used text</text>'
    + '<use href="#used" y="40"/></svg>',
  breaks: `<style>h2{break-before:page} p{orphans:3;widows:3}</style>${Array.from({ length: 4 }, (_, index) =>
    `<h2>Section ${index}</h2><p>${words(200)}</p>`).join('')}`
}

test('text that is laid out or drawn in difficult ways is published', async () => {
  const pdf = await publish(job(Object.values(difficult).join('')), { browser: chromium(process.env.BROWSER), root, policies: [] })
  assert.ok(pdf.length > 1000)
})

test('text printed as an image because of a filter or reflection is refused, unless it may be hidden', async () => {
  const filtered = '<p>Plain</p><div style="filter:blur(0.1px)">Filtered</div>'
  await assert.rejects(run(job(filtered), (content) => content), /<div> "Filtered" is printed as an image, because it uses a CSS filter or reflection/)
  const reflected = '<p>Plain</p><p style="-webkit-box-reflect:below 0">Reflected</p>'
  await assert.rejects(run(job(reflected), (content) => content), /<p> "Reflected" is printed as an image/)
  const allowed = '<p>Plain</p><div style="filter:blur(0.1px)" data-sheetfed-allow-hidden>Filtered</div>'
  assert.ok((await run(job(allowed), (content) => content)).length > 1000)
})

test('text that needs its ActualText is checked, and missing text in it is refused', async () => {
  const hindi = `<p lang="hi">हिन्दी में कुछ पाठ। क्षत्रिय प्रार्थना</p><p>${words(20)}</p>`
  assert.ok((await run(job(hindi), (content) => content)).length > 1000)
  const remove = changeText(0, 0, () => '')
  await assert.rejects(run(job(hindi), remove), /<p> "हिन्दी में कुछ पाठ। क्षत्रिय प्रार्थना" is missing/)
  assert.ok(remove.changes > 1)
})
