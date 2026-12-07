// Checks markings in the real PDF: their text, that they can be seen, and which content is on each page.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { chromium } from '../src/chromium.js'
import { readToolsFile } from '../src/fop.js'
import { createMarkings, JobError, publish } from '../src/publish.js'

// A font file to supply, from the DocBook tools' fonts when FOP_TOOLS is set.
const FONT = process.env.FOP_TOOLS && (await readToolsFile(process.env.FOP_TOOLS)).fonts
  .find(({ family, style, weight }) => family === 'Liberation Serif' && style === 'normal' && weight === '700')?.path
let root
before(() => {
  assert.ok(process.env.BROWSER, 'Set BROWSER to a Chromium executable.')
  root = mkdtempSync(join(tmpdir(), 'sheetfed-test-'))
})
after(() => root && rmSync(root, { recursive: true, force: true }))

function print(css, body, job = {}, options = {}) {
  writeFileSync(join(root, 'document.html'), `<!doctype html><html lang="en"><meta charset="utf-8"><title>T</title>
    <style>body { margin: 0; font: 12pt serif } ${css}</style><body>${body}`)
  return publish({
    document: 'document.html', page: { size: 'A4', margins: '20mm' },
    markings: { classification: 'MARKED' }, target: { type: 'pdf' }, ...job
  }, { browser: chromium(process.env.BROWSER), root, policies: [], ...options })
}
const readPages = (pdf) => execFileSync('pdftotext', ['-eol', 'unix', '-layout', '-', '-'], { input: pdf }).toString().split('\f').slice(0, -1)

/** Counts red pixels in the top and bottom margins of every page. Text in a PDF can still be hidden. */
function readRed(pdf) {
  return readPages(pdf).map((_, index) => {
    const number = String(index + 1)
    const image = execFileSync('pdftoppm', ['-r', '50', '-f', number, '-l', number, '-singlefile', '-'], { input: pdf, maxBuffer: 1e8 })
    const header = /^P6\s+(\d+)\s+(\d+)\s+255\s/.exec(image.subarray(0, 50).toString('latin1'))
    const [width, height] = [Number(header[1]), Number(header[2])]
    const count = (from, to) => {
      let red = 0
      for (let i = header[0].length + from * width * 3; i < header[0].length + to * width * 3; i += 3) {
        if (image[i] > 150 && image[i + 1] < 150 && image[i + 2] < 150) red += 1
      }
      return red
    }
    return [count(0, 39), count(height - 39, height)] // 20 mm at 50 dpi.
  }).flat()
}
let usual
async function assertVisible(pdf) {
  usual ??= Math.min(...readRed(await print('', '<p>text</p>')))
  for (const red of readRed(pdf)) assert.ok(red > usual * 0.8 && red < usual * 1.25, `${red} red pixels, usually ${usual}`)
  for (const page of readPages(pdf)) assert.equal(page.match(/MARKED/g)?.length, 2, page)
}

test('checks marking text and styles', () => {
  const create = createMarkings({ style: { color: 'green' }, maxLength: 9 })
  assert.equal(create(undefined), null)
  assert.equal(create({}), null)
  assert.deepEqual(Object.keys(create({ classification: 'A', pages: { annex: { handling: 'B' } } })), ['', 'annex'])
  assert.deepEqual(create({ classification: 'A"' })['']['top-center'], {
    color: 'green', 'text-align': 'center', 'white-space': 'pre', content: '"\\41 \\22 "'
  })
  for (const bad of [
    { classification: 'TOO LONG TEXT' }, { classification: 'A\nB' }, { classification: ' ' }, { classification: 1 }, { other: 'A' },
    { pages: { annex: { classification: 'A' } } }, { classification: 'A', pages: { annex: {} } }, { classification: 'A', pages: [] },
    { classification: 'A', pages: { annex: { classification: 'B', pages: {} } } }, { classification: 'A', pages: { annex: 'B' } }
  ]) assert.throws(() => create(bad), undefined, JSON.stringify(bad))
  for (const options of [{ style: 'red' }, { style: null }, { maxLength: 0 }]) assert.throws(() => createMarkings(options))
})

test('rejects invalid results from a marking function', async () => {
  const box = { content: '"A"' }
  for (const result of [
    null, undefined, {}, { annex: { 'top-center': box } }, { '': {} }, { '': { 'top-center': {} } }, { '': { middle: box } },
    { '': { 'top-center': { content: '"A"; } body { display: none' } } }, { '': { 'top-center': { content: '"A" /*' } } },
    { '': { 'top-center': { 'Content x': 'a', ...box } } }, { '': { 'top-center': box }, 'a b': { 'top-center': box } },
    { '': { 'top-center': box }, auto: { 'top-center': box } }
  ]) {
    const refused = print('', '<p>text</p>', {}, { markings: () => result, browser: () => assert.fail('browser started') })
    await assert.rejects(refused, JobError, JSON.stringify(result))
  }
  await assert.rejects(print('', '<p>text</p>', {}, { markings: () => ({ '': { 'top-center': { content: 'nonsense(' } } }) }), /could not be added/)
})

test('prints unusual text exactly and uses a supplied font', { skip: !(FONT && existsSync(FONT)) && 'needs FOP_TOOLS with Liberation Serif Bold' }, async () => {
  copyFileSync(FONT, join(root, 'font.ttf'))
  const text = `A"\; } <b> 'é' {1}`
  const pdf = await print('', '<p>text</p>', { markings: { classification: text }, fonts: [{ family: 'Supplied', source: 'font.ttf' }] },
    { markings: createMarkings({ style: { 'font-family': 'Supplied', 'font-size': '10pt' } }) })
  assert.equal(readPages(pdf)[0].split(text).length - 1, 2)
  const fonts = execFileSync('pdffonts', ['-'], { input: pdf }).toString()
  assert.match(fonts, /LiberationSerif-Bold/)
  assert.doesNotMatch(fonts, /Sans/)
})

const attacks = {
  'a fixed cover': ['.c { position: fixed; inset: -40mm; background: white; z-index: 2147483647 }', '<div class="c" data-sheetfed-allow-hidden></div>'],
  'an absolute cover': ['.c { position: absolute; top: -40mm; left: -40mm; width: 400mm; height: 400mm; background: white; z-index: 99 }', '<div class="c" data-sheetfed-allow-hidden></div>'],
  'a shadow cover': ['.c { width: 9px; height: 9px; box-shadow: 0 0 0 200mm white; position: relative }', '<div class="c" data-sheetfed-allow-hidden></div>'],
  'an outline cover': ['html { outline: 60mm solid white }'],
  'a replaced marking': ['@page { @top-center { content: "OTHER" !important } }'],
  'a replaced first marking': ['@page :first { @top-center { content: "OTHER" !important } }'],
  'a replaced marking on a named page': ['@page x { @bottom-center { content: "OTHER" !important } } p { page: x }'],
  'a replaced marking in a layer': ['@layer a { @page { @top-center { content: "OTHER" !important } } }'],
  'a replaced marking in @media': ['@media print { @page { @top-center { content: "OTHER" !important } } }'],
  'a moved marking': ['@page { @top-center { text-indent: -999px } }'],
  'a wide header beside it': ['@page { @top-left { content: "LONG LONG LONG LONG LONG LONG LONG LONG LONG LONG LONG"; background: white } }'],
  'a wide header with a set width': ['@page { @top-left { content: "A"; width: 120mm; background: white } }'],
  'no margins on the first page': ['@page :first { margin: 0 !important }'],
  'small margins on left pages': ['@page :left { margin-top: 4mm !important }'],
  'a text indent': ['@page { text-indent: -999px }'],
  'transparent text on html': ['html { -webkit-text-fill-color: transparent } p { -webkit-text-fill-color: black }'],
  'disguised text': ['html { -webkit-text-security: disc }'],
  'wide letter spacing': ['@page { letter-spacing: 90px } html { letter-spacing: 9px }'],
  'lower case': ['html { text-transform: lowercase }'],
  'reversed text': ['html { direction: rtl; unicode-bidi: bidi-override }'],
  'no line height': ['html { line-height: 0 } p { line-height: 1.2 }'],
  'vertical writing': ['@page { writing-mode: vertical-rl }'],
  'zoom': ['html { zoom: 0.1 }'],
  'hidden html': ['html { visibility: hidden } body { visibility: visible }'],
  'a text outline': ['html { -webkit-text-stroke: 3px white } p { -webkit-text-stroke: 0 }'],
  'a wide text outline behind the text': ['html { -webkit-text-stroke: 6px white; paint-order: stroke }'],
  'small capitals': ['html { font-variant-caps: all-petite-caps }'],
  'a dark colour scheme': ['html { color-scheme: dark }'],
  'html that is not displayed': ['html { display: none }'],
  'a page background': ['@page { background: red }'],
  'a page background image': ['@page { background: linear-gradient(red, red) }'],
  'faint html': ['html { opacity: 0.01 }'],
  'hidden page': ['@page { visibility: hidden; opacity: 0; color: white !important; font-size: 0 !important }']
}
for (const [name, [css, body = '']] of Object.entries(attacks)) {
  test(`refuses, or clearly prints the markings despite, ${name}`, async () => {
    let pdf
    try {
      pdf = await print(css, `<p>text</p>${body}`)
    } catch (error) {
      assert.ok(error instanceof JobError, error.stack)
      return
    }
    await assertVisible(pdf)
  })
}

const crowded = {
  'a tall header': ['@page { @top-left { content: "A\\a B\\a C"; white-space: pre; font-size: 40pt } }', /@top-left does not fit/],
  'a wide header': [`@page { @bottom-left { content: "${'WORD '.repeat(60)}" } }`, /@bottom-left does not fit/],
  'headers that do not fit side by side': [`@page { @top-left { content: "${'W'.repeat(30)}" } @top-right { content: "${'W'.repeat(30)}" } }`, /along the top .* do not fit/],
  'a wide side note': ['@page { @left-middle { content: "SIDE NOTE THAT IS TOO WIDE" } }', /@left-middle does not fit/],
  'a wide corner': ['@page { @top-left-corner { content: "CORNER TEXT THAT IS TOO WIDE" } }', /@top-left-corner does not fit/],
  'a large image': ['@page { @top-left { content: url("data:image/svg+xml,<svg xmlns=\'http://www.w3.org/2000/svg\' width=\'90\' height=\'200\'/>") } }', /@top-left does not fit/],
  'header text set on the page': ['@page { font-size: 70pt; @top-left { content: "BIG" } }', /@top-left does not fit/],
  'a header with a small width': ['@page { @top-left { content: "SOME LONGER TEXT"; width: 10mm } }', /@top-left does not fit/]
}
for (const [name, [css, reason]] of Object.entries(crowded)) {
  test(`refuses ${name}`, async () => {
    await assert.rejects(print(css, '<p>text</p>', { markings: {} }), (error) => error instanceof JobError && reason.test(error.message))
  })
}

test('allows headers, footers and page numbers that fit beside the markings', async () => {
  const pdf = await print('@page { @top-left { content: "Title" } @top-right { content: "Page " counter(page) " of " counter(pages) } }',
    '<p>one</p><p style="break-before: page">two</p>', { page: { size: 'A4', margins: '20mm', numbers: true } })
  await assertVisible(pdf)
  readPages(pdf).forEach((page, index) => assert.match(page, new RegExp(`Title[^]*Page ${index + 1} of 2[^]*${index + 1} ?/ ?2`)))
})

test('allows a document that supports light and dark colour schemes', async () => {
  await assertVisible(await print('html { color-scheme: light dark; background: white }', '<p>text</p>'))
})

test('keeps long and tall markings away from the content', async () => {
  const long = 'W'.repeat(40)
  const input = { markings: { classification: long, handling: long } }
  const pdf = await print('', '<p>CONTENT</p>'.repeat(120), input)
  const bbox = execFileSync('pdftotext', ['-eol', 'unix', '-bbox', '-', '-'], { input: pdf }).toString()
  const words = [...bbox.matchAll(/yMin="([\d.]+)".*?yMax="([\d.]+)">(\w+)</g)].map(([, top, bottom, word]) => ({ top: +top, bottom: +bottom, word }))
  const content = words.filter(({ word }) => word === 'CONTENT')
  const marks = words.filter(({ word }) => /^W+$/.test(word))
  assert.equal(content.length, 120)
  const header = Math.max(...marks.filter(({ top }) => top < 400).map(({ bottom }) => bottom))
  const footer = Math.min(...marks.filter(({ top }) => top > 400).map(({ top }) => top))
  assert.ok(content.every(({ top, bottom }) => top > header && bottom < footer), `${header} ${footer}`)

  await assert.rejects(print('', '<p>text</p>', { ...input, page: { size: 'A4', margins: '5mm' } }), /@top-center does not fit/)
  await assert.rejects(print('', '<p>text</p>', { ...input, page: { size: 'A5', margins: '20mm' } }), /@top-center does not fit/)
  await assert.rejects(print('', '<p>text</p>', {}, { markings: createMarkings({ style: { 'font-size': '60pt' } }) }), /@top-center does not fit/)
})

test('centres markings in the top and bottom margins, away from the paper edge', async () => {
  const pdf = await print('', '<p>text</p>')
  const bbox = execFileSync('pdftotext', ['-eol', 'unix', '-bbox', '-', '-'], { input: pdf }).toString()
  const marks = [...bbox.matchAll(/yMin="([\d.]+)".*?yMax="([\d.]+)">MARKED</g)].map(([, top, bottom]) => (+top + +bottom) / 2)
  const margin = 20 / 25.4 * 72
  const height = 297 / 25.4 * 72
  assert.equal(marks.length, 2)
  assert.ok(Math.abs(marks[0] - margin / 2) < 2, `top marking centre ${marks[0]}`)
  assert.ok(Math.abs(marks[1] - (height - margin / 2)) < 2, `bottom marking centre ${marks[1]}`)
})

// Each word of content starts with the marking that must be on its page.
async function printSections(css, body, usualMarking = 'LOW', annexMarking = 'HIGH') {
  const pdf = await print(`.annex { page: annex } ${css}`, body.replaceAll('USUAL', `${usualMarking}text`).replaceAll('ANNEX', `${annexMarking}text`), {
    markings: { classification: usualMarking, pages: { annex: { classification: annexMarking } } }
  })
  const result = readPages(pdf).map((page) => {
    const marks = page.match(/\b(LOW|HIGH)\b/g) ?? []
    const content = page.match(/\b(LOW|HIGH)text/g) ?? []
    assert.equal(marks.length, 2, page)
    assert.equal(marks[0], marks[1], page)
    for (const word of content) assert.equal(word, `${marks[0]}text`, `Wrong marking:\n${page}`)
    return marks[0]
  })
  return result
}
const USUAL = '<div>USUAL</div>'
const ANNEX = '<div class="annex">ANNEX</div>'

const sections = {
  'normal sections': ['', `${USUAL}${ANNEX}${USUAL}`],
  'long sections': ['', `<div>${'<p>USUAL</p>'.repeat(60)}</div><div class="annex">${'<p>ANNEX</p>'.repeat(90)}</div>${USUAL}`],
  'an annex first': ['', `${ANNEX}${USUAL}`],
  'two annexes': ['', `${USUAL}${ANNEX}${USUAL}${ANNEX}`],
  'break-before: avoid': ['.annex { break-before: avoid; break-after: avoid }', `${USUAL}${ANNEX}${USUAL}`],
  'flex, grid and table sections': ['.f { display: flex } .g { display: grid } .t { display: table }',
    `<div class="f">USUAL</div><div class="annex g">ANNEX</div><div class="t">USUAL</div><div class="annex f">ANNEX</div>`],
  'columns, floats and tables inside a section': ['section { columns: 2; overflow: hidden } .left { float: left }',
    `${USUAL}<section class="annex"><div class="left">ANNEX</div><table><tr><td>ANNEX</td></tr></table>${'<p>ANNEX</p>'.repeat(40)}</section>${USUAL}`],
  'a landscape annex': ['@page annex { size: A4 landscape }', `${USUAL}${ANNEX}${USUAL}`],
  'another page name with the usual marking': ['@page wide { size: A4 landscape } .wide { page: wide }', `${USUAL}<div class="wide">USUAL</div>${ANNEX}`],
  'hidden elements between sections': ['', `${USUAL}<script>1</script><div hidden class="annex">ANNEX</div>${ANNEX}<template>x</template>`]
}
for (const [name, [css, body]] of Object.entries(sections)) {
  test(`puts the right marking on every page with ${name}`, async () => {
    for (const markings of [['LOW', 'HIGH'], ['HIGH', 'LOW']]) {
      assert.equal(new Set(await printSections(css, body, ...markings)).size, 2)
    }
  })
}

const unsafe = {
  'inline text': ['', '<p>USUAL <b class="annex">ANNEX</b></p>'],
  'an inline block': ['.annex { display: inline-block }', `${USUAL}${ANNEX}`],
  'a float': ['.annex { float: left }', `${USUAL}${ANNEX}`],
  'an absolute element': ['.annex { position: absolute }', `${USUAL}${ANNEX}`],
  'a moved section': ['.annex { position: relative; top: -20px }', `${USUAL}${ANNEX}`],
  'a transformed section': ['.annex { transform: translateY(-20px) }', `${USUAL}${ANNEX}`],
  'a translated section': ['.annex { translate: 0 -20px }', `${USUAL}${ANNEX}`],
  'a flex item': ['.f { display: flex }', `<div class="f">${USUAL}${ANNEX}</div>`],
  'a grid item': ['.f { display: grid }', `<div class="f">${USUAL}${ANNEX}</div>`],
  'a table cell': ['', '<table><tr><td>USUAL</td><td class="annex">ANNEX</td></tr></table>'],
  'a table row': ['', '<table><tr><td>USUAL</td></tr><tr class="annex"><td>ANNEX</td></tr></table>'],
  'a nested section': ['', `<main>${USUAL}${ANNEX}</main>`],
  'columns around sections': ['.f { columns: 2 }', `<div class="f">${USUAL}${ANNEX}</div>`],
  'columns on the body': ['body { columns: 2 }', `${USUAL}${ANNEX}`],
  'columns on html': ['html { columns: 2 }', `${USUAL}${ANNEX}`],
  'a flex body': ['body { display: flex }', `${USUAL}${ANNEX}`],
  'display: contents': ['.annex { display: contents }', `${USUAL}${ANNEX}`],
  'size containment': ['.annex { contain: size; height: 90px }', `${USUAL}${ANNEX}`],
  'a negative margin': ['.annex { margin-top: -20px }', `<div>USUAL<br>USUAL<br>USUAL</div>${ANNEX}`],
  'a negative margin on a child': ['.k { margin-top: -40px }', `<div>USUAL<br>USUAL<br>USUAL</div><div class="annex"><div class="k">ANNEX</div></div>`],
  'text that spills out of a fixed height': ['.annex { height: 10px }', `${USUAL}<div class="annex">${'<p>ANNEX</p>'.repeat(5)}</div><div style="height: 300px"></div>`],
  'a tall float that leaves its section': ['.k { float: left }', `<div><div class="k">${'<p>USUAL</p>'.repeat(9)}</div></div>${ANNEX}`],
  'an absolute child outside its section': ['.k { position: absolute; top: 0 }', `<div style="height: 90px">USUAL</div><div class="annex"><div class="k" style="margin-top: 40px">ANNEX</div></div>`],
  'a marked absolute child outside its section': ['.k { position: absolute; top: 40px }', `<div style="height: 90px">USUAL</div><div class="annex">ANNEX<div class="k" data-sheetfed-allow-hidden>ANNEX</div></div>`],
  'a marked fixed element': ['.k { position: fixed }', `${USUAL}<div class="annex">ANNEX<div class="k" data-sheetfed-allow-hidden>ANNEX</div></div>`],
  'positioned text added by CSS': ['.annex::before { content: "HIGHtext"; position: absolute; top: 0 }', `${USUAL}${ANNEX}`],
  'another page name inside a section': ['.k { page: other }', `${USUAL}<div class="annex"><div class="k">ANNEX</div></div>`],
  'a page name on the body': ['body { page: annex }', `${USUAL}${ANNEX}`],
  'text directly in the body': ['', `USUAL${ANNEX}`],
  'shadow DOM content with another page name': ['', `${USUAL}<div class="annex">ANNEX</div><div><template shadowrootmode="open"><p style="page: annex">ANNEX</p></template></div>`]
}
for (const [name, [css, body]] of Object.entries(unsafe)) {
  test(`refuses different markings with ${name}`, async () => {
    await assert.rejects(printSections(css, body), (error) => {
      assert.ok(error instanceof JobError, error.stack)
      assert.match(error.message, /different marking|section|fixed|page name/)
      return true
    })
  })
}

test('refuses a marking for a page name that is not used', async () => {
  await assert.rejects(printSections('.annex { page: anex }', `${USUAL}${ANNEX}`), /pages named "annex", but the document does not use/)
  await assert.rejects(printSections('', `${USUAL}<div hidden class="annex">ANNEX</div>`), /does not use that name/)
})
