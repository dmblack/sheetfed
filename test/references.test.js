// Checks page numbers, footnotes, missing characters and unsupported features in the real PDF.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { chromium } from '../src/chromium.js'
import { changesPageCounter, findUnsupported } from '../src/features.js'
import { readPdf } from '../src/pdf.js'
import { JobError, publish } from '../src/publish.js'

let root
before(() => {
  assert.ok(process.env.BROWSER, 'Set BROWSER to a Chromium executable.')
  root = mkdtempSync(join(tmpdir(), 'sheetfed-test-'))
})
after(() => root && rmSync(root, { recursive: true, force: true }))

function print(css, body, job = {}) {
  writeFileSync(join(root, 'document.html'), `<!doctype html><html lang="en"><meta charset="utf-8"><title>T</title>
    <style>body { margin: 0; font: 12pt serif } p { margin: 0 0 4pt } ${css}</style><body>${body}`)
  return publish({
    document: 'document.html', page: { size: 'A4', margins: '20mm' }, target: { type: 'pdf' }, ...job
  }, { browser: chromium(process.env.BROWSER), root, policies: [], timeout: 60_000 })
}
const refuses = (promise, reason) => assert.rejects(promise, (error) => {
  assert.ok(error instanceof JobError, error.stack)
  assert.match(error.message, reason)
  return true
})
const repeat = (times, make) => Array.from({ length: times }, (_, index) => make(index)).join('')
const paragraphs = (times) => repeat(times, () => '<p>body</p>')
const readPages = (pdf) => execFileSync('pdftotext', ['-eol', 'unix', '-layout', '-', '-'], { input: pdf, maxBuffer: 1e9 }).toString().split('\f').slice(0, -1)

function readWords(pdf) {
  const xml = execFileSync('pdftotext', ['-eol', 'unix', '-bbox', '-', '-'], { input: pdf, maxBuffer: 1e9 }).toString()
  return xml.split('<page ').slice(1).map((page) => ({
    height: Number(/height="([\d.]+)"/.exec(page)[1]),
    words: [...page.matchAll(/yMin="([-\d.]+)" xMax="[-\d.]+" yMax="([-\d.]+)">([^<]*)</g)]
      .map(([, top, bottom, text]) => ({ top: Number(top), bottom: Number(bottom), text }))
  }))
}

// ---- Page numbers ----

const contents = (count) => repeat(count, (n) => `<p><a href="#s${n}">Section</a> TOC${n}:<a href="#s${n}" data-sheetfed-page></a></p>`)
const chapters = (count, length) => repeat(count, (n) => `<h1 id="s${n}">HEAD${n}.</h1>${paragraphs(length(n))}`)
function assertContents(pdf, count) {
  const pages = readPages(pdf)
  const all = pages.join('\n')
  for (let n = 0; n < count; n += 1) {
    const shown = Number(new RegExp(`TOC${n}:\\s*(\\d+)`).exec(all)?.[1])
    assert.equal(shown, pages.findIndex((page) => page.includes(`HEAD${n}.`)) + 1, `section ${n}`)
  }
  return pages.length
}

test('adds the right page numbers to a table of contents', async () => {
  assert.ok(assertContents(await print('h1 { break-before: page }', contents(5) + chapters(5, (n) => n * 30)), 5) > 8)
})

test('updates page numbers when adding them moves the content', async () => {
  // Large numbers push the contents onto more pages, which moves every section.
  const css = 'a[data-sheetfed-page] { font-size: 60pt; display: inline-block } h1 { break-before: page }'
  assert.ok(assertContents(await print(css, contents(30) + chapters(30, () => 5)), 30) > 32)
})

test('settles page numbers that depend on each other', async () => {
  // The section is on page 1 only if its number is 2, and on page 2 only if its number is 1.
  const css = 'a[data-sheetfed-page] { display: block; height: 100px; overflow: hidden } #box:has(+ #s0) { height: 820px }'
  const body = `<div id="box"></div><h1 id="s0">HEAD0.</h1>TOC0:<a href="#s0" data-sheetfed-page></a>`
  assertContents(await print(css, body), 1)
})

test('finds the start of sections and headings at the top of a page', async () => {
  // Each length of text moves the heading by one line, so some start at the very top of a page.
  const body = repeat(40, (n) => `${n % 2 ? `<section id="s${n}" style="padding-top: 30px"><div><h1>HEAD${n}.</h1></div></section>`
    : `<h1 id="s${n}" style="line-height: 0.8">HEAD${n}.</h1>`}${paragraphs(37 + (n % 3))}`)
  assertContents(await print('h1 { break-after: avoid; font-size: 24pt }', contents(40) + body), 40)
})

test('supports unusual IDs', async () => {
  const body = `TOC0:<a href="#a%20b" data-sheetfed-page></a> TOC1:<a href="#${encodeURIComponent('é(x)/#%')}" data-sheetfed-page></a>
    <h1 id="a b" style="break-before: page">HEAD0.</h1><h1 id="é(x)/#%" style="break-before: page">HEAD1.</h1>`
  assertContents(await print('', body), 2)
})

const badLinks = {
  'a missing ID': ['<a href="#none" data-sheetfed-page></a>', /no element with the ID "none"/],
  'a web address': ['<a href="https://example.test/" data-sheetfed-page></a>', /needs a link to an ID/],
  'an element that is not a link': ['<span data-sheetfed-page></span>', /needs a link to an ID/],
  'an empty target': ['<a href="#x" data-sheetfed-page></a><div id="x"></div>', /must be a block with text/],
  'an inline target': ['<a href="#x" data-sheetfed-page></a><p>a <b id="x">b</b></p>', /must be a block with text/],
  'a target that is not printed': ['<a href="#x" data-sheetfed-page></a><p id="x" hidden>x</p>', /"#x" is not printed/],
  'shadow DOM': ['<div><template shadowrootmode="open"><a href="#x" data-sheetfed-page></a></template></div><p id="x">x</p>', /shadow DOM/]
}
for (const [name, [body, reason]] of Object.entries(badLinks)) {
  test(`refuses a page number for ${name}`, () => refuses(print('', `<p>text</p>${body}`), reason))
}

test('refuses page numbers when the CSS changes the page counter', async () => {
  const body = '<a href="#x" data-sheetfed-page></a><p id="x">x</p>'
  await refuses(print('@page { counter-reset: page 5 }', body), /changes the page counter/)
  await print('@page { counter-reset: page 5 }', '<p>no page numbers</p>')
})

// ---- Footnotes ----

const ref = (n, text = '') => `REF${n}.<span data-sheetfed-footnote>NOTE${n}. ${text}</span>`

/** Every note must be under all other text on its reference's page, and above the margin. */
function assertNotes(pdf, count, { margin = 20, firstMargin = margin, tolerance = 1.5, padding = 0 } = {}) {
  const pages = readWords(pdf)
  const seen = new Set()
  pages.forEach(({ height, words }, index) => {
    const find = (pattern) => words.filter(({ text }) => pattern.test(text))
    const numbers = (pattern) => find(pattern).map(({ text }) => Number(/(\d+)\./.exec(text)[1])).sort((a, b) => a - b)
    const refs = numbers(/REF\d+\./)
    assert.deepEqual(numbers(/NOTE\d+\./), refs, `page ${index + 1}`)
    refs.forEach((n) => { assert.ok(!seen.has(n), `note ${n} is repeated`); seen.add(n) })
    if (!refs.length) return
    const notes = find(/^(NOTE\d+\.|note)$/)
    const body = find(/^(REF\d+\..*|body)$/)
    const limit = height - ((index ? margin : firstMargin) / 25.4) * 72
    const start = Math.min(...notes.map(({ top }) => top))
    assert.ok(Math.max(...notes.map(({ bottom }) => bottom)) <= limit + tolerance, `notes are in the margin of page ${index + 1}`)
    assert.ok(Math.max(...notes.map(({ bottom }) => bottom)) > limit - 12 - padding, `notes are not at the bottom of page ${index + 1}`)
    assert.ok(body.every(({ bottom }) => bottom <= start + tolerance), `text is behind the notes on page ${index + 1}`)
  })
  assert.equal(seen.size, count)
  return pages.length
}
const withNotes = (times, every, make = (content) => `<p>${content}</p>`) =>
  repeat(times, (n) => make(n % every === 1 ? `body ${ref(n)}` : 'body', n))
const countNotes = (times, every) => Array.from({ length: times }, (_, n) => n).filter((n) => n % every === 1).length

const noteLayouts = {
  'paragraphs': ['', withNotes(150, 20), countNotes(150, 20)],
  'many notes on a page': ['', withNotes(90, 4), countNotes(90, 4)],
  'table rows': ['table { width: 100% }', `<table><thead><tr><th>head</th></tr></thead>${withNotes(120, 15, (c) => `<tr><td>${c}</td></tr>`)}</table>`, countNotes(120, 15)],
  'lists': ['', `<ol>${withNotes(120, 15, (c) => `<li>${c}</li>`)}</ol>`, countNotes(120, 15)],
  'grids and flex rows': ['.g { display: grid; grid-template-columns: 1fr 1fr } .f { display: flex }',
    `<div class="g">${withNotes(120, 15)}</div><div class="f"><div>${paragraphs(50)}</div><div><p>${ref(999)}</p></div></div>`, countNotes(120, 15) + 1],
  'columns': ['section { columns: 2 }', `<section>${withNotes(200, 25)}</section>`, countNotes(200, 25)],
  'long notes': ['', repeat(60, (n) => `<p>body ${n % 15 === 1 ? ref(n, 'note '.repeat(150)) : ''}</p>`), 4],
  'long paragraphs that cross pages': ['', repeat(14, (p) => `<p>${repeat(20, (n) => `${'body '.repeat(9)}${n % 5 === 1 ? `${ref(p * 100 + n)} ` : ''}`)}</p>`), 56],
  'table cells that cross pages': ['td { vertical-align: top }', `<table>${repeat(3, (r) => `<tr><td>${repeat(30, (n) => `${'body '.repeat(9)}${n % 9 === 1 ? `${ref(r * 100 + n)} ` : ''}`)}</td><td>${'body '.repeat(200)}</td></tr>`)}</table>`, 12],
  'a reference on the last line of a page': ['', repeat(45, (n) => `<p>body ${n > 30 ? ref(n) : ''}</p>`), 14],
  'forced breaks': ['.b { break-before: page }', repeat(4, (n) => `<div class="b"><p>body ${ref(n)}</p>${paragraphs(20)}</div>`), 4],
  'landscape pages between portrait pages': ['@page wide { size: A4 landscape } .wide { page: wide }',
    `<div>${withNotes(60, 20)}</div><div class="wide">${repeat(60, (n) => `<p>body ${n % 20 === 1 ? ref(n + 500) : ''}</p>`)}</div><div>${repeat(60, (n) => `<p>body ${n % 20 === 1 ? ref(n + 900) : ''}</p>`)}</div>`, 9],
  'different first, left and right margins': ['@page :first { margin-top: 70mm } @page :left { margin-left: 40mm } @page :right { margin-top: 35mm }', withNotes(150, 20), countNotes(150, 20)],
  'a different bottom margin on the first page': ['@page :first { margin-bottom: 60mm }', withNotes(150, 30), countNotes(150, 30), 60],
  'padding at the end of the body': ['body { padding-bottom: 30px }', withNotes(100, 20), countNotes(100, 20)],
  'restyled notes': ['.sheetfed-notes { font-size: 14pt; border: 3px solid; padding: 12px } .sheetfed-note-ref { color: red } a { margin: 2px }', withNotes(100, 20), countNotes(100, 20)]
}
for (const [name, [css, body, count, firstMargin]] of Object.entries(noteLayouts)) {
  test(`puts footnotes on the right pages with ${name}`, async () => {
    // The restyled notes have a 12px padding and a 3px border, or 11.25 points.
    assertNotes(await print(css, body), count, { padding: name === 'restyled notes' ? 11.25 : 0, firstMargin })
  })
}

test('places custom raised numbers correctly, or refuses them if their page is not clear', async () => {
  // Each amount of text moves the numbers, so some are on the first line of a page.
  let published = 0
  for (const extra of [0, 1, 2]) {
    const css = '.sheetfed-note-ref { line-height: 0 } p { line-height: 1.1 }'
    const body = paragraphs(extra) + repeat(130, (n) => `<p>body ${n % 12 === 1 ? ref(n) : ''}</p>`)
    let pdf
    try {
      pdf = await print(css, body)
    } catch (error) {
      assert.ok(error instanceof JobError, error.stack)
      assert.match(error.message, /could be on page|above the top of the page|not on the same page/)
      continue
    }
    assertNotes(pdf, countNotes(130, 12))
    published += 1
  }
  assert.ok(published > 0)
})

for (const size of ['A5', 'Letter', '211mm 293mm', '183.3mm 251.7mm']) {
  test(`puts footnotes on the right pages of ${size}`, async () => {
    assertNotes(await print('', withNotes(100, 12), { page: { size, margins: '17mm' } }), countNotes(100, 12), { margin: 17 })
  })
}

test('keeps footnotes in place in a long document', async () => {
  const body = repeat(300, (n) => `<div style="break-before: page"><p>body ${n % 23 === 1 || n === 299 ? ref(n) : ''}</p></div>`)
  assert.equal(assertNotes(await print('', body), 14), 300)
})

test('adds contents page numbers, footnotes, markings and page numbers together', async () => {
  const css = '@page annex { size: A4 landscape } .annex { page: annex } h1 { break-before: page }'
  const body = `<main>${contents(3)}${repeat(2, (n) => `<h1 id="s${n}">HEAD${n}.</h1>${repeat(50, (i) => `<p>body ${i % 20 === 1 ? ref(n * 100 + i) : ''}</p>`)}`)}</main>
    <section class="annex"><h1 id="s2">HEAD2.</h1><p>body ${ref(900)}</p></section>`
  const pdf = await print(css, body, {
    page: { size: 'A4', margins: '20mm', numbers: true },
    markings: { classification: 'LOW', pages: { annex: { classification: 'HIGH' } } }
  })
  assertNotes(pdf, 7)
  assertContents(pdf, 3)
  const pages = readPages(pdf)
  pages.forEach((page, index) => {
    assert.equal(page.match(index === pages.length - 1 ? /HIGH/g : /LOW/g)?.length, 2)
    assert.match(page, new RegExp(`${index + 1} ?/ ?${pages.length}`))
  })
  assert.match(pages.at(-1), /NOTE900/)
})

test('keeps formatting, links and accessibility tags in footnotes', async () => {
  const pdf = await print('', '<p>text<span data-sheetfed-footnote>See <em>this</em> <a href="https://example.test/x">link</a>.</span></p>')
  assert.match(execFileSync('pdffonts', ['-'], { input: pdf }).toString(), /Italic/)
  const source = pdf.toString('latin1')
  assert.match(source, /https:\/\/example\.test\/x/)
  assert.equal(source.match(/\/Subtype \/Link/g).length, 3)
  assert.match(execFileSync('pdfinfo', ['-struct-text', '-'], { input: pdf }).toString(), /See/)
})

test('gives identical bytes with page numbers and footnotes', async () => {
  const input = ['', `${contents(1)}<h1 id="s0">HEAD0.</h1>${withNotes(60, 20)}`, { target: { type: 'pdf', date: '2026-01-02T03:04:05Z' } }]
  assert.ok((await print(...input)).equals(await print(...input)))
})

// Content that does not respect the space for footnotes must be refused, or must not reach it.
const intruders = {
  'floats': ['.l { float: left; width: 45% }', `<div class="l">${paragraphs(90)}</div>`],
  'a tall inline block': ['.i { display: inline-block }', `<div class="i">${paragraphs(70)}</div>`],
  'a tall picture': ['', `<img width="300" height="900" src="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==">`],
  'tall SVG text': ['', `<svg width="90" height="960">${repeat(47, (n) => `<text y="${n * 20 + 15}">body</text>`)}</svg>`],
  'size containment': ['.s { contain: size; height: 930px }', `<div class="s">${paragraphs(43)}</div>`],
  'positioned text': ['.a { position: absolute; top: 930px }', '<div class="a">body</div>'],
  'moved text': ['.m { position: relative; top: 100px }', `${paragraphs(38)}<p class="m">body</p>`],
  'transformed text': ['.m { transform: translateY(100px) }', `${paragraphs(38)}<p class="m">body</p>`],
  'a faint tall block': ['.i { display: inline-block; opacity: 0.9 }', `<div class="i">${paragraphs(70)}</div>`],
  'a tall line': ['b { line-height: 950px }', '<b>body</b>'],
  'a table that cannot split': ['table { display: inline-table }', `<table>${repeat(60, () => '<tr><td>body</td></tr>')}</table>`]
}
for (const [name, [css, body]] of Object.entries(intruders)) {
  test(`never prints text behind footnotes with ${name}`, async () => {
    let pdf
    try {
      pdf = await print(css, `${withNotes(8, 3)}${body}${withNotes(60, 3, (c, n) => `<p>${c.replace(/(REF|NOTE)(\d+)/g, (_, w, d) => w + (Number(d) + 100))}</p>`)}`)
    } catch (error) {
      assert.ok(error instanceof JobError, error.stack)
      return
    }
    assertNotes(pdf, countNotes(8, 3) + countNotes(60, 3))
    // Pictures have no words, so look at the PDF's items too.
    const { pages, readItems } = readPdf(pdf)
    pages.forEach((_, page) => assert.ok(!readItems(page).some(({ kind, bottom }) => kind === 'image' && bottom < 80)))
  })
}

const badNotes = {
  'empty text': ['<p>a<span data-sheetfed-footnote> </span></p>', /empty/],
  'another footnote': ['<p>a<span data-sheetfed-footnote>b<span data-sheetfed-footnote>c</span></span></p>', /another footnote/],
  'a repeated table header': ['<table><thead><tr><th>a<span data-sheetfed-footnote>b</span></th></tr></thead><tr><td>c</td></tr></table>', /could be repeated/],
  'a link around it': ['<a href="#x">a<span data-sheetfed-footnote>b</span></a><p id="x">x</p>', /inside a link/],
  'hidden text': ['<p hidden>a<span data-sheetfed-footnote>b</span></p><p>c</p>', /Footnote 1 is not printed/],
  'a reserved ID': ['<p id="sheetfed-note-1">a<span data-sheetfed-footnote>b</span></p>', /reserved/],
  'too much text': [`<p>a<span data-sheetfed-footnote>${'many words '.repeat(900)}</span></p>`, /more than half/],
  'content that is too wide': [`<p>a<span data-sheetfed-footnote>${'wide'.repeat(60)}</span></p>`, /too wide/],
  'padding at the top of the body': ['<style>body { padding-top: 9px }</style><p>a<span data-sheetfed-footnote>b</span></p>', /top padding/],
  'columns on the body': ['<style>body { columns: 2 }</style><p>a<span data-sheetfed-footnote>b</span></p>', /normal blocks/],
  'unclear page margins': ['<style>@page a { margin-bottom: 60mm } .a { page: a }</style><div>a<span data-sheetfed-footnote>b</span></div><div class="a">c</div>', /must have the same top and bottom margins/]
}
for (const [name, [body, reason]] of Object.entries(badNotes)) {
  test(`refuses a footnote with ${name}`, () => refuses(print('', body), reason))
}

// ---- Missing characters ----

// A noncharacter: Unicode will never assign it, so no font on any computer has it.
const GLYPH = '\u{FDD0}'
const missing = {
  'text': ['', `<p>Symbol ${GLYPH} here</p>`, /U\+FDD0 "\u{FDD0}" in <p> "Symbol \u{FDD0} here" \(font-family: serif\)/u],
  'private characters': ['', '<p>ab</p>', /U\+E123/],
  'text added by CSS': ['p::after { content: "\\FDD0" }', '<p>text</p>', /U\+FDD0 .* in <p>::after/],
  'a page header': ['@page { @top-left { content: "\\FDD0" } }', '<p>text</p>', /U\+FDD0 .* in @top-left/],
  'SVG text': ['', `<svg><text x="9" y="20">${GLYPH}</text></svg>`, /U\+FDD0 .* in <text>/],
  'shadow DOM': ['', `<div><template shadowrootmode="open"><p>${GLYPH}</p></template></div>`, /U\+FDD0 .* in <p>/],
  'faint text': ['p { opacity: 0.5 }', `<p>${GLYPH}</p>`, /U\+FDD0/],
  'a footnote': ['', `<p>a<span data-sheetfed-footnote>b ${GLYPH}</span></p>`, /U\+FDD0/]
}
for (const [name, [css, body, reason]] of Object.entries(missing)) {
  test(`refuses missing characters in ${name}`, () => refuses(print(css, body), reason))
}

test('names the page with a missing character and checks markings', async () => {
  await refuses(print('', `<p>one</p><p style="break-before: page">${GLYPH}</p>`), /\(page 2\)/)
  await refuses(print('', '<p>text</p>', { markings: { classification: GLYPH } }), /U\+FDD0 .* in @(top|bottom)-center/)
})

test('allows accents, symbols and characters that cannot be seen', async () => {
  await print('', '<p>Naïve café — “quotes” • ½ € ≤ →</p><p>soft­hyphen zero​width non‑breaking space é</p>')
})

// ---- Unsupported features ----

test('finds unsupported print features in the original CSS', () => {
  for (const css of [
    'a::after { content: target-counter(attr(href url), page) }', 'a::after { content: target-text(attr(href)) }', 'p::after{content:leader(".")}',
    'h1 { string-set: title content() }', '@page { @top-left { content: string(title) } }', '.r { position: running(x) }',
    '@page { @top-left { content: element(x) } }', 'span { FLOAT: footnote }', '@page { @footnote { border: 0 } }', 'i::footnote-call { color: red }',
    '@page :nth(2) { margin: 0 }', '@page x:blank { margin: 0 }', 'h1 { break-before: right }', 'h1 { page-break-after:left }', '@page { size: A4; marks: crop }'
  ]) assert.equal(findUnsupported([css]).length, 1, css)
  assert.deepEqual(findUnsupported([
    '/* float: footnote */ p { content: "target-counter(x)"; float: left; break-before: page }', "p { background: url('leader(1)') }",
    '@page :first { margin: 0 } @page :left { size: A4 } .my-leader { color: red } li:nth-child(2) { color: red } .marks { color: red }'
  ]), [])
  assert.equal(changesPageCounter(['@page { counter-increment: page 2 }']), true)
  assert.equal(changesPageCounter(['h1 { counter-reset: chapter } /* counter-reset: page */']), false)
})

test('refuses unsupported features in every kind of stylesheet', async () => {
  const bad = 'p { float: footnote }'
  await refuses(print(bad, '<p>x</p>'), /does not support:\n  float: footnote: use data-sheetfed-footnote/)
  await refuses(print('', '<p style="float: footnote">x</p>'), /float: footnote/)
  writeFileSync(join(root, 'import.css'), bad)
  writeFileSync(join(root, 'outer.css'), '@import "import.css";')
  await refuses(print('', '<p>x</p>', { styles: ['outer.css'] }), /float: footnote/)
  await refuses(print('', '<div><template shadowrootmode="open"><style>p { float: footnote }</style><p>x</p></template></div>'), /float: footnote/)
  writeFileSync(join(root, 'sheet.js'), `const s = new CSSStyleSheet(); s.replaceSync('p { color: red }'); document.adoptedStyleSheets = [s]`)
  await print('', '<p>x</p>', { scripts: ['sheet.js'] })
})

// ---- The PDF reader ----

test('stops if the PDF is not what it expects', async () => {
  const pdf = await print('', '<p>text</p>')
  assert.equal(readPdf(pdf).readItems(0).filter(({ kind }) => kind === 'text').length, 1)
  for (const change of [
    (text) => text.replace('startxref', 'startxxxx'), (text) => text.replace(/\/Root \d+ 0 R/, '/Rxxt 1 0 R'),
    (text) => text.replace('/MediaBox', '/MediaBxx'), (text) => text.replace('/Contents', '/Cxntents'),
    (text) => text.replace(/\nxref/, '\nxxxx'), () => '%PDF-1.4'
  ]) {
    const broken = Buffer.from(change(pdf.toString('latin1')), 'latin1')
    assert.throws(() => readPdf(broken).readItems(0), /Cannot check the PDF made by this browser/)
  }
})
