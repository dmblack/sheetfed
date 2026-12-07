// Compares the content check with the real PDF. Each case is refused or allowed, and why is checked too.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { chromium } from '../src/chromium.js'
import { JobError, publish } from '../src/publish.js'

let root
before(() => {
  assert.ok(process.env.BROWSER, 'Set BROWSER to a Chromium executable.')
  root = mkdtempSync(join(tmpdir(), 'sheetfed-test-'))
})
after(() => root && rmSync(root, { recursive: true, force: true }))

function check(css, body, extra = {}) {
  writeFileSync(join(root, 'document.html'), `<!doctype html><html lang="en"><meta charset="utf-8"><title>T</title>
    <style>body { margin: 0; font: 12pt serif } ${css}</style><body>${body}`)
  return publish({
    document: 'document.html', page: { size: 'A4', margins: '20mm' }, target: { type: 'pdf' }, ...extra
  }, { browser: chromium(process.env.BROWSER), root, policies: [] })
}
const repeat = (times, make) => Array.from({ length: times }, (_, index) => make(index)).join('')
const paragraphs = (times) => repeat(times, () => '<p>text</p>')
const table = (columns) => `<table><tr>${repeat(columns, () => '<td>column</td>')}</tr></table>`
const NOWRAP = 'td { white-space: nowrap; padding: 6px }'
const WHITE = "data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg'><rect width='9' height='9'/></svg>"

const refused = {
  'a wide table': [NOWRAP, table(20), /<td> "column" is too wide for the page/],
  'a table that Chromium would shrink all the text to fit': [NOWRAP, table(13), /too wide/],
  'a wide table that is allowed to wrap': ['td { padding: 12px }', table(20), /too wide/],
  'a long word': ['', `<p>${'word'.repeat(60)}</p>`, /<p> "wordword.* is too wide/],
  'a long web address in a table': ['', `<table><tr><td>https://example.test/${'path/'.repeat(40)}</td></tr></table>`, /too wide/],
  'code that does not wrap': ['', `<pre>${'code '.repeat(40)}</pre>`, /<pre>.*too wide/],
  'a wide flex row': ['.box { display: flex } .box > div { flex: none; width: 120px }',
    `<div class="box">${repeat(9, () => '<div>item</div>')}</div>`, /too wide/],
  'a wide grid': ['.box { display: grid; grid-template-columns: repeat(9, 110px) }',
    `<div class="box">${repeat(9, () => '<div>item</div>')}</div>`, /too wide/],
  'text off the left edge': ['', '<div style="margin-left: -80px">text</div>', /off its edge/],
  'text above the page': ['', '<div style="position: absolute; top: -60px">text</div>', /above the top of the page/],
  'a wide image': ['', `<img src="${WHITE}" width="900" height="20">`, /<img> is too wide/],
  'a wide table in shadow DOM': ['', `<div><template shadowrootmode="open"><style>${NOWRAP}</style>${table(20)}</template></div>`, /too wide/],
  'wide text added by CSS': ['p::after { content: "' + 'added'.repeat(40) + '" }', '<p>text</p>', /<p> "addedadded.*text added by CSS/],
  'a web address added by CSS': ['a::after { content: " (" attr(href) ")" }',
    `<p><a href="https://example.test/${'path'.repeat(40)}">link</a></p>`, /text added by CSS/],
  'a scrolling box': ['div { overflow: auto; height: 100px }', `<div>${paragraphs(9)}</div>`, /is cut off by <div>/],
  'a box that hides overflow': ['div { overflow: hidden; height: 100px }', `<div>${paragraphs(9)}</div>`, /is cut off by <div>/],
  'a collapsed panel': ['div { overflow: hidden; height: 0 }', `<div>${paragraphs(2)}</div>`, /is cut off by <div>/],
  'a body that hides overflow': ['html, body { height: 100%; overflow: hidden }', paragraphs(60), /is cut off by <body>/],
  'paint containment': ['div { contain: paint; height: 30px }', `<div>${paragraphs(4)}</div>`, /is cut off by <div>/],
  'an ellipsis': ['p { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; width: 90px }',
    `<p>${'some words '.repeat(5)}</p>`, /is cut off by <p>/],
  'a line limit': ['p { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; width: 90px }',
    `<p>${'some words '.repeat(20)}</p>`, /hides text|is cut off/],
  'clip-path': ['p { clip-path: inset(0 0 60% 0) }', '<p>text</p>', /clip-path/],
  'closed details': ['', '<details><summary>title</summary><p>inside</p></details>', /<details> "inside" is closed/],
  'a small text box': ['', `<textarea rows="2">${'line\n'.repeat(9)}</textarea>`, /too small for its text/],
  'a frame': ['', '<iframe srcdoc="text"></iframe>', /cannot be checked/],
  'a fixed header': ['div { position: fixed; top: 0; height: 60px }', `<div>header</div>${paragraphs(60)}`, /<div> "header" uses position: fixed/],
  'a box covering text': ['section { position: relative } div { position: absolute; inset: 0; background: white }',
    `<section>${paragraphs(2)}<div></div></section>`, /<p> "text" is covered by <div>/],
  'a box covering the text of the element it is in': ['section { position: relative } div { position: absolute; inset: 0; background: white }',
    '<section>text<div></div></section>', /<section> "text" is covered by <div>/],
  'an image covering text': ['section { position: relative } img { position: absolute; inset: 0; width: 100%; height: 100% }',
    `<section>${paragraphs(2)}<img src="${WHITE}"></section>`, /is covered by <img>/],
  'a ::after box covering its children': [
    'section { position: relative } section::after { content: ""; position: absolute; inset: 0; background: white }',
    `<section>${paragraphs(2)}</section>`, /is covered by <section::after>/],
  'a ::after box covering its own text': [
    'p { position: relative } p::after { content: ""; position: absolute; inset: 0; background: white }',
    '<p>text</p>', /is covered by <p::after>/],
  'a shadow covering text': ['section { position: relative } div { position: absolute; top: 0; width: 1px; height: 1px; box-shadow: 0 0 0 200px white }',
    `<section>${paragraphs(2)}<div></div></section>`, /is covered by <the shadow of div>/],
  'an offset shadow covering text': ['div { width: 200px; height: 20px; box-shadow: 0 30px white; position: relative }',
    `<div></div>${paragraphs(3)}`, /is covered by <the shadow of div>/],
  'text the same colour as the page': ['p { color: white }', '<p>text</p>', /<p> "text" is the same colour as its background/],
  'text the same colour as its box': ['div { background: #222 } p { color: #242424 }', '<div><p>text</p></div>', /same colour as its background/],
  'transparent text': ['p { color: transparent }', '<p>text</p>', /is transparent/],
  'positioned text added by CSS off the page': [
    'p { position: relative } p::after { content: "added text"; position: absolute; left: 620px; width: 200px }',
    '<p>text</p>', /text added by CSS/],
  'fixed text added by CSS': ['p::after { content: "added"; position: fixed; top: 0 }', '<p>text</p>', /::before or ::after with position: fixed/],
  'a negative margin covering text': ['div { margin-top: -60px; height: 60px; background: white; position: relative }',
    `${paragraphs(3)}<div></div>`, /is covered by <div>/],
  'text on top of text': ['div { height: 20px }', `<div>${paragraphs(4)}</div>${paragraphs(4)}`, /overlaps "text"/],
  'a table running into the next column': [`section { columns: 2 } ${NOWRAP}`,
    `<section>${table(7)}${paragraphs(40)}</section>`, /overlaps/],
  'content too wide for a narrower named page': [`@page narrow { size: A5 } .narrow { page: narrow } ${NOWRAP}`,
    `<p>text</p><div class="narrow">${table(8)}</div>`, /too wide/],
  'content too wide for a narrower first page': [`@page :first { margin: 20mm 70mm } ${NOWRAP}`, table(6), /too wide/],
  'content too wide for a first page, despite later rules for right pages': [`@page :first { margin: 20mm 70mm } @page :right { margin: 5mm } @page :left { margin: 5mm } ${NOWRAP}`, table(6), /too wide/],
  'content too wide for page padding': [`@page { padding: 0 30mm } ${NOWRAP}`, table(8), /too wide/]
}

const allowed = {
  'a wide table on a landscape page': `@page wide { size: A4 landscape } .wide { page: wide } ${NOWRAP}|<p>text</p><div class="wide">${table(13)}</div>`,
  'a table that fits': `${NOWRAP}|${table(8)}`,
  'text for screen readers only': `span { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0, 0, 0, 0); white-space: nowrap }|<span>a long hidden label</span><p>text</p>`,
  'a sticky table header': `th { position: sticky; top: 0; background: white }|<table><thead><tr><th>head</th></tr></thead><tbody>${repeat(60, () => '<tr><td>text</td></tr>')}</tbody></table>`,
  'superscripts and subscripts': `|${repeat(9, () => '<p>text<sup>2</sup> H<sub>2</sub>O</p>')}`,
  'a rotated chart label': '|<svg width="200" height="200"><text x="20" y="100" transform="rotate(-90 20 100)">axis</text></svg>',
  'content hidden in print': '@media print { div { display: none } } div { width: 3000px }|<div>menu</div><p>text</p>',
  'content that is only wide on screen': `@media screen { div { width: 3000px } }|<div>${paragraphs(2)}</div>`,
  'highlighted words that wrap across lines': `mark { background: yellow }|<p>${'some words '.repeat(9)}<mark>${'marked words '.repeat(20)}</mark>${'more words '.repeat(9)}</p>`,
  'a light tint over text': 'section { position: relative } div { position: absolute; inset: 0; background: rgba(255, 255, 0, 0.2) }|<section><p>text</p><div></div></section>',
  'white text on a dark box': 'div { background: #222; color: white }|<div><p>text</p></div>',
  'white text on a dark picture': `section { position: relative; height: 90px } img { position: absolute; inset: 0; width: 100%; height: 100% } p { position: relative; color: white }|<section><img src="${WHITE}"><p>text</p></section>`,
  'white text on a background gradient': 'div { background: linear-gradient(black, navy); color: white }|<div><p>text</p></div>',
  'gradient text': 'p { background: linear-gradient(red, blue); background-clip: text; color: transparent }|<p>text</p>',
  'ordinary shadows around boxes': `div { box-shadow: 0 0 0 1px grey, 0 2px 8px rgba(0, 0, 0, 0.3), inset 0 0 0 9px #eee; margin: 12px 0; padding: 12px }|<div>text</div><div>text</div>${paragraphs(2)}`,
  'a positioned label added by CSS': 'p { position: relative; padding-left: 60px } p::before { content: "Note"; position: absolute; left: 0 }|<p>text</p>',
  'right-to-left text': `|<div dir="rtl">${paragraphs(5)}</div>`,
  'spaces at the end of a line': `pre { white-space: pre-wrap }|<pre>${'code' + ' '.repeat(300)}\ncode</pre>`,
  'a short web address added by CSS': 'a::after { content: " (" attr(href) ")" }|<p><a href="https://example.test/">link</a></p>',
  'an absolute child outside a hidden box': 'div { overflow: hidden; height: 20px } span { position: absolute; margin-top: 40px }|<div><span>text</span></div><div style="height: 80px"></div><p>text</p>',
  'open details': '|<details open><summary>title</summary><p>inside</p></details>',
  'a marked watermark': `div { position: fixed; top: 40%; z-index: -1 }|<div data-sheetfed-allow-hidden>DRAFT</div>${paragraphs(60)}`,
  'a marked box that hides text': 'div { overflow: hidden; height: 10px }|<div data-sheetfed-allow-hidden>decoration<br>decoration</div><p>text</p>'
}

for (const [name, [css, body, reason]] of Object.entries(refused)) {
  test(`refuses ${name}`, async () => {
    await assert.rejects(check(css, body), (error) => {
      assert.ok(error instanceof JobError, error.stack)
      assert.match(error.message, /^Some content could be lost or hard to read:\n/)
      assert.match(error.message, reason)
      return true
    })
  })
}

for (const [name, source] of Object.entries(allowed)) {
  test(`allows ${name}`, async () => {
    const split = source.indexOf('|')
    await check(source.slice(0, split), source.slice(split + 1))
  })
}

// Prints each case to see where the text really starts, because Chromium does not always follow CSS order.
const G = '@page { size: A4; margin: 20mm }'
const FIRST = '@page :first { margin: 70mm 60mm }'
const RIGHT = '@page :right { margin: 35mm 60mm }'
const IMPORTANT = '@page :first { margin: 70mm 60mm !important }'
const pageRuleOrders = [
  [[G + FIRST], 70], [[FIRST + G], 70], [[G, FIRST], 70], [[FIRST, G], 20], [[G + FIRST + RIGHT], 70], [[G + RIGHT + FIRST], 70],
  [[G + FIRST, RIGHT], 35], [[IMPORTANT, G], 70], [[FIRST, '@media print { @page { margin: 20mm } }'], 20], [[`@media screen { ${FIRST} }`, G], 20]
]
// One test for each order, so that a slow machine does not reach the time limit for a single test.
for (const [sheets, expected] of pageRuleOrders) {
  test(`uses page rules in the order that Chromium prints them: ${sheets.join(' | ')}`, async () => {
    const body = (content) => `${sheets.map((css) => `<style>${css}</style>`).join('')}${content}`
    const pdf = await check('', body('<p style="margin: 0">START</p>'), { page: undefined })
    const top = Number(/yMin="([\d.]+)"[^>]*>START/.exec(execFileSync('pdftotext', ['-eol', 'unix', '-bbox', '-', '-'], { input: pdf }).toString())[1])
    assert.ok(Math.abs((top / 72) * 25.4 - expected) < 2, `${sheets.join(' | ')} printed ${top}`)
    // 110 mm only fits when the narrow margins are not used.
    const wide = check('', body('<p style="width: 110mm; white-space: nowrap">START<span style="float: right">END</span></p>'), { page: undefined })
    if (expected === 20) await wide
    else await assert.rejects(wide, /too wide/, sheets.join(' | '))
  })
}

test('refuses page rules in layers', async () => {
  for (const css of ['@layer a { @page { margin: 9mm } }', '@layer a { @media print { @page :first { margin: 9mm } } }']) {
    await assert.rejects(check(css, '<p>text</p>'), /@page rules inside @layer are not supported/)
  }
  await check('@layer a { p { color: red } }', '<p>text</p>')
})

test('the job replaces general page settings, but not those for first or named pages', async () => {
  const css = `@page { size: A5; margin: 5mm; border: 9px solid } @page :first { margin-top: 70mm }
    @page wide { size: A4 landscape } .wide { page: wide }`
  const pdf = await check(css, '<div>FIRST</div><div class="wide">WIDE</div><div>LAST</div>', {
    page: { size: 'A4', margins: '30mm', border: '1px solid red' }
  })
  const pages = execFileSync('pdftotext', ['-eol', 'unix', '-bbox', '-', '-'], { input: pdf }).toString().split('<page ').slice(1).map((page) => {
    const [, width, height] = /width="([\d.]+)" height="([\d.]+)"/.exec(page)
    const [, left, top] = /xMin="([\d.]+)" yMin="([\d.]+)"/.exec(page.slice(page.indexOf('<word')))
    return [width, height, left, top].map((value) => Math.round((value / 72) * 25.4))
  })
  const near = (actual, expected) => actual.forEach((value, index) => assert.ok(Math.abs(value - expected[index]) <= 2, `${actual} is not ${expected}`))
  near(pages[0], [210, 297, 30, 70])
  near(pages[1], [297, 210, 30, 30])
  near(pages[2], [210, 297, 30, 30])
  await assert.rejects(check('@page { @bottom-right { content: "x" } }', '<p>text</p>', { page: { size: 'A4', margins: '20mm', numbers: true } }),
    /page\.numbers uses @bottom-right/)
})

test('uses page settings from the document, the job and Chromium\'s default', async () => {
  const wide = `${NOWRAP}|`.slice(0, -1)
  // Ten columns fit on A4 landscape but not A5. The same table is checked with each kind of setting.
  await check(`${wide} @page { size: A4 landscape; margin: 10mm }`, table(10), { page: undefined })
  await check(wide, table(10), { page: { size: 'A4', orientation: 'landscape', margins: '10mm' } })
  await check(wide, table(10), { page: { size: '297mm 210mm', margins: '10mm' } })
  await check(wide, table(10), { page: undefined }) // Letter with 1 cm margins.
  await assert.rejects(check(`${wide} @page { size: A5 }`, table(10), { page: undefined }), /too wide/)
  await assert.rejects(check(wide, table(10), { page: { size: '148mm 210mm' } }), /too wide/)
  await assert.rejects(check('', '<p>text</p>', { page: { size: 'A5', margins: '80mm' } }), /no room for content/)
})

test('does not change the size of the text that is printed', async () => {
  const height = (pdf) => {
    const [, top, bottom] = /yMin="([\d.]+)" xMax="[\d.]+" yMax="([\d.]+)">SAMPLE</.exec(
      execFileSync('pdftotext', ['-eol', 'unix', '-bbox', '-', '-'], { input: pdf }).toString())
    return bottom - top
  }
  const alone = height(await check('', '<p>SAMPLE</p>'))
  const withTable = height(await check(NOWRAP, `<p>SAMPLE</p>${table(8)}`))
  assert.ok(Math.abs(alone - withTable) < 0.05, `${alone} and ${withTable}`)
})
