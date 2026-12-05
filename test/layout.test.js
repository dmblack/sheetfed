// Checks that Chromium's page layout keeps all the text: printed once, visible, inside the margins and
// not overlapping. Needs pdftotext and pdftoppm from Poppler.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { chromium } from '../src/chromium.js'
import { publish } from '../src/publish.js'

const MARGIN = (20 / 25.4) * 72 - 3 // 20 mm in points, with 3 points of tolerance.
const DPI = 100
let root
before(() => {
  assert.ok(process.env.BROWSER, 'Set BROWSER to a Chromium executable.')
  root = mkdtempSync(join(tmpdir(), 'sheetfed-test-'))
})
after(() => root && rmSync(root, { recursive: true, force: true }))

let count
const word = () => `K${String(++count).padStart(4, '0')}`
const repeat = (times, make) => Array.from({ length: times }, make).join('')
const paragraphs = (times) => repeat(times, () => `<p>${word()}</p>`)
const lines = (times) => repeat(times, () => `${word()}<br>`)
const head = '<thead><tr><th>HEAD</th></tr></thead>'

function readWords(pdf) {
  const xml = execFileSync('pdftotext', ['-eol', 'unix', '-bbox', '-', '-'], { input: pdf, maxBuffer: 1e9 }).toString()
  return xml.split('<page ').slice(1).map((page) => {
    const [, width, height] = /width="([\d.]+)" height="([\d.]+)"/.exec(page).map(Number)
    const pattern = /xMin="([-\d.]+)" yMin="([-\d.]+)" xMax="([-\d.]+)" yMax="([-\d.]+)">(K\d{4})</g
    const words = [...page.matchAll(pattern)].map(([, left, top, right, bottom, text]) => (
      { text, left: +left, top: +top, right: +right, bottom: +bottom }))
    return { width, height, words }
  })
}

// The share of each word's box that is dark. Text can be in a PDF but covered or cut off.
function readInk(pdf, pages) {
  return pages.flatMap(({ words }, index) => {
    const number = String(index + 1)
    const image = execFileSync('pdftoppm', ['-r', String(DPI), '-gray', '-f', number, '-l', number, '-singlefile', '-'],
      { input: pdf, maxBuffer: 1e9 })
    const header = /^P5\s+(\d+)\s+(\d+)\s+255\s/.exec(image.subarray(0, 40).toString('latin1'))
    const [width, height] = [Number(header[1]), Number(header[2])]
    const pixels = (points, limit) => Math.min(limit, Math.max(0, Math.round((points * DPI) / 72)))
    return words.map(({ text, left, top, right, bottom }) => {
      let dark = 0
      for (let y = pixels(top, height); y < pixels(bottom, height); y += 1) {
        for (let x = pixels(left, width); x < pixels(right, width); x += 1) {
          if (image[header[0].length + y * width + x] < 140) dark += 1
        }
      }
      return { text, ink: dark / ((right - left) * (bottom - top)) }
    })
  })
}

// Each word's ink as a share of the usual word's, from the last check, to tell a thin font from covered text.
let inkShares = {}

function findProblems(pdf, expected) {
  const pages = readWords(pdf)
  const seen = pages.flatMap(({ words }) => words.map(({ text }) => text))
  const ink = readInk(pdf, pages)
  // Compare with nearly the darkest word, so this still works when most words are hidden.
  const usual = ink.map((item) => item.ink).sort((a, b) => a - b)[Math.floor(ink.length * 0.9)]
  const problems = {
    missing: expected.filter((text) => !seen.includes(text)),
    repeated: seen.filter((text, index) => seen.indexOf(text) !== index),
    // Covered text has almost no ink. Words of thin characters, such as 1 and 7, can have about half as much in
    // some fonts, such as those of Windows.
    hidden: ink.filter((item) => item.ink < usual * 0.4).map(({ text }) => text),
    outside: [],
    overlapping: []
  }
  for (const { width, height, words } of pages) {
    words.forEach((a, index) => {
      if (a.left < MARGIN || a.top < MARGIN || a.right > width - MARGIN || a.bottom > height - MARGIN) {
        problems.outside.push(a.text)
      }
      for (const b of words.slice(index + 1)) {
        const across = Math.min(a.right, b.right) - Math.max(a.left, b.left)
        const down = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top)
        if (across > 2 && down > (a.bottom - a.top) / 2) problems.overlapping.push(`${a.text}+${b.text}`)
      }
    })
  }
  inkShares = Object.fromEntries(ink.map((item) => [item.text, Number((item.ink / usual).toFixed(2))]))
  return Object.fromEntries(Object.entries(problems).filter(([, found]) => found.length))
}

// Sheetfed's own check would refuse the deliberate mistakes below, so those layouts turn it off.
async function layOut(make, attributes = '', markings = { classification: 'EXAMPLE', handling: 'Handling' }) {
  count = 0
  const [css, body] = make()
  const expected = Array.from({ length: count }, (_, index) => `K${String(index + 1).padStart(4, '0')}`)
  writeFileSync(join(root, 'document.html'), `<!doctype html><html lang="en"><meta charset="utf-8"><title>T</title>
    <style>body { margin: 0; font: 12pt serif } p { margin: 0 0 4pt } ${css}</style><body ${attributes}>${body}`)
  const pdf = await publish({
    document: 'document.html',
    page: { size: 'A4', margins: '20mm' },
    markings,
    target: { type: 'pdf' }
  }, { browser: chromium(process.env.BROWSER), root, policies: [] })
  return { problems: findProblems(pdf, expected), pages: readWords(pdf).length }
}

const layouts = {
  'paragraphs': () => ['', paragraphs(120)],
  'a long table with a repeated header': () => ['table { width: 100% }',
    `<table>${head}<tbody>${repeat(90, () => `<tr><td>${word()}</td></tr>`)}</tbody></table>`],
  'a repeated table footer': () => ['table { width: 100% }',
    `<table>${head}<tfoot><tr><td>FOOT</td></tr></tfoot><tbody>${repeat(100, () => `<tr><td>${word()}</td></tr>`)}</tbody></table>`],
  'table rows taller than a page': () => ['td { vertical-align: top }',
    `${paragraphs(10)}<table>${head}<tbody>${repeat(2, () => `<tr><td>${lines(80)}</td></tr>`)}</tbody></table>${paragraphs(5)}`],
  'table rows that should not split': () => ['tr { break-inside: avoid }',
    `<table>${head}<tbody>${repeat(14, () => `<tr><td>${lines(9)}</td></tr>`)}</tbody></table>`],
  'an unsplittable block taller than a page': () => ['.box { break-inside: avoid; border: 1px solid }',
    `${paragraphs(8)}<div class="box">${paragraphs(60)}</div>${paragraphs(8)}`],
  'headings kept with the next line': () => ['h2 { break-after: avoid }', repeat(30, () => `<h2>${word()}</h2>${paragraphs(2)}`)],
  'nested lists': () => ['', `<ol>${repeat(12, () => `<li>${word()}<ul>${repeat(8, () => `<li>${word()}</li>`)}</ul></li>`)}</ol>`],
  'a flex column': () => ['.box { display: flex; flex-direction: column }', `<div class="box">${paragraphs(110)}</div>`],
  'a flex row with long items': () => ['.box { display: flex } .box > div { flex: 1 }',
    `${paragraphs(6)}<div class="box"><div>${paragraphs(60)}</div><div>${paragraphs(50)}</div></div>${paragraphs(5)}`],
  'a grid': () => ['.box { display: grid; grid-template-columns: 1fr 1fr; gap: 8px }',
    `<div class="box">${repeat(40, () => `<div>${paragraphs(3)}</div>`)}</div>`],
  'columns': () => ['.box { columns: 2 }', `${paragraphs(5)}<div class="box">${paragraphs(150)}</div>${paragraphs(5)}`],
  'floats': () => ['.left { float: left; width: 45% } .right { float: right; width: 45% } .end { clear: both }',
    `${paragraphs(5)}<div class="left">${paragraphs(50)}</div><div class="right">${paragraphs(45)}</div><div class="end">${paragraphs(5)}</div>`],
  'a code block': () => ['', `${paragraphs(4)}<pre>${repeat(150, () => `${word()}\n`)}</pre>${paragraphs(4)}`],
  'a box with hidden overflow': () => ['.box { overflow: hidden }', `${paragraphs(5)}<div class="box">${paragraphs(70)}</div>${paragraphs(5)}`],
  'a box that scrolls on screen': () => ['.box { overflow: auto }', `${paragraphs(5)}<div class="box">${paragraphs(70)}</div>${paragraphs(5)}`],
  'an inline block taller than a page': () => ['.box { display: inline-block; width: 100% }',
    `${paragraphs(5)}<div class="box">${paragraphs(70)}</div>${paragraphs(5)}`],
  'portrait and landscape pages': () => ['@page wide { size: A4 landscape } .wide { page: wide }',
    `${paragraphs(40)}<div class="wide">${paragraphs(40)}</div>${paragraphs(40)}`],
  'forced page breaks': () => ['.page { break-before: page }', repeat(5, () => `<div class="page">${paragraphs(25)}</div>`)],
  'a header in the page margin': () => ['@page { @top-left { content: "HEADER"; background: white } }', paragraphs(100)]
}

for (const [name, make] of Object.entries(layouts)) {
  test(`keeps all the text in ${name}`, async () => {
    const { problems, pages } = await layOut(make)
    assert.deepEqual(problems, {}, `${JSON.stringify(problems)}${problems.hidden ? `, with ${problems.hidden.map((text) => `${text} at ${inkShares[text]}`).join(', ')} of the usual ink` : ''}`)
    assert.ok(pages > 1, 'This layout should cross a page break.')
  })
}

test('the checker finds hidden, overlapping, cut-off, repeated and missing text', async () => {
  const { problems } = await layOut(() => {
    const normal = paragraphs(20)
    const covered = `<div style="position:relative">${word()}<div style="position:absolute;inset:0;background:white"></div></div>`
    const overlapping = `<div style="position:relative;height:2em"><span style="position:absolute;left:0">${word()}</span>
      <span style="position:absolute;left:4px">${word()}</span></div>`
    const cutOff = `<div style="margin-left:-10mm">${word()}</div>` // Chromium cuts this off at the margin.
    const repeated = word()
    const missing = `<p hidden>${word()}</p>`
    return ['', `${normal}${covered}${overlapping}${cutOff}<p>${repeated}</p><p>${repeated}</p>${missing}`]
  }, 'data-sheetfed-allow-hidden')
  assert.ok(problems.hidden?.includes('K0021'), JSON.stringify(problems))
  assert.deepEqual(problems.overlapping, ['K0022+K0023'])
  assert.deepEqual(problems.repeated, ['K0025'])
  assert.deepEqual(problems.missing, ['K0024', 'K0026'])
})

test('the checker finds hidden text when most words are hidden', async () => {
  const { problems } = await layOut(() => ['', `${paragraphs(2)}<div style="position:relative">${paragraphs(6)}
    <div style="position:absolute;inset:0;background:white"></div></div>`], 'data-sheetfed-allow-hidden')
  assert.deepEqual(problems.hidden, ['K0003', 'K0004', 'K0005', 'K0006', 'K0007', 'K0008'])
})

test('the checker finds text in the margins', async () => {
  const { problems } = await layOut(() => ['@page :first { margin: 5mm !important }', paragraphs(3)], '', {}) // Markings would not fit.
  assert.deepEqual(problems, { outside: ['K0001', 'K0002', 'K0003'] })
})
