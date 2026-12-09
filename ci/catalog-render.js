/**
 * @file Renders the complete pinned NIST catalog separately from the browser test suites.
 * @example FOP_TOOLS=ci/tools.json npm run test:catalog
 * @description Checks upstream hashes, source-to-DocBook coverage and the checked PDF without network access.
 */
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { test } from 'node:test'
import { readXml } from '../src/fo.js'
import { readToolsFile } from '../src/fop.js'
import { publish } from '../src/publish.js'

/** Fixed fixture location and subprocess adapter, independent of the invoking working directory. */
const fixture = fileURLToPath(new URL('../test/fixtures/nist-sp800-53/', import.meta.url))
const execute = promisify(execFile)
const maximumHeapMb = 2048

/**
 * Normalizes XML prose for comparisons without changing its letters, punctuation or parameter placeholders.
 * @param {string} text Extracted XML text.
 * @returns {string} Text with insignificant XML whitespace collapsed.
 */
const prose = (text) => text.replace(/\s+/g, ' ').trim()

/**
 * Reads comparable inventories from the source OSCAL and converted DocBook using a streaming event reader.
 * @param {string} xml Complete UTF-8 XML source.
 * @param {boolean} source Whether the input uses the pinned OSCAL vocabulary rather than DocBook.
 * @returns {object} Ordered identifiers, control headings, paragraphs, parameter choices and citations.
 */
function inventory(xml, source) {
  const result = { families: [], controls: [], parameters: [], parts: [], paragraphs: [], inserts: [], resources: [], choices: [], citations: [], samples: {}, baseControls: 0 }
  const roles = { 'oscal-family': 'families', 'oscal-control': 'controls', 'oscal-param': 'parameters', 'oscal-part': 'parts',
    'oscal-p': 'paragraphs', 'oscal-insert': 'inserts', 'oscal-resource': 'resources', 'oscal-choice': 'choices', 'oscal-citation': 'citations' }
  const names = { group: 'families', control: 'controls', param: 'parameters', part: 'parts', p: 'paragraphs',
    insert: 'inserts', resource: 'resources', choice: 'choices', text: 'citations' }
  const stack = []
  readXml(xml, {
    /** Records identifiers and accumulates only prose fields, keeping the inventory smaller than the XML tree. */
    open(name, attributes) {
      const parent = stack.at(-1)
      const kind = source ? names[name] : roles[attributes.role]
      const entry = { name, kind, part: attributes.name, text: '', capture: ['paragraphs', 'choices', 'citations'].includes(kind) || name === 'title' }
      if (source && name === 'p' && parent?.part === 'guidance') entry.sample = stack.findLast(({ control }) => control)?.control.id
      if (kind === 'controls') {
        entry.control = { id: source ? attributes.id : attributes['xml:id'], title: '', label: '' }
        result.controls.push(entry.control)
        if (source && parent?.name === 'group') result.baseControls += 1
      } else if (kind && !['paragraphs', 'choices', 'citations'].includes(kind)) {
        result[kind].push(source ? (attributes.id ?? attributes['id-ref'] ?? attributes.uuid) :
          (attributes['xml:id']?.replace(/^resource-/, '') ?? attributes.linkend))
      }
      if (source && name === 'prop' && parent?.control && attributes.name === 'label' && !attributes.class) parent.control.label = attributes.value
      if (source && kind === 'inserts') {
        for (const ancestor of stack) if (ancestor.capture) ancestor.text += `[Parameter: ${attributes['id-ref']}]`
      }
      stack.push(entry)
    },
    /** Includes nested inline text in every enclosing paragraph, choice or citation being compared. */
    text(value) {
      for (const entry of stack) if (entry.capture) entry.text += value
    },
    /** Finalizes prose in document order and associates each control's immediate title with its identifier. */
    close() {
      const entry = stack.pop()
      if (entry.name === 'title' && stack.at(-1)?.control) stack.at(-1).control.title = prose(entry.text)
      if (['paragraphs', 'choices', 'citations'].includes(entry.kind)) result[entry.kind].push(prose(entry.text))
      if (source && ['ac-1', 'ir-4', 'sr-12'].includes(entry.sample) && !result.samples[entry.sample]) result.samples[entry.sample] = prose(entry.text).slice(0, 100)
    }
  })
  return result
}

/**
 * Reads Linux cgroup-v2 memory evidence when exposed; other hosts still report Node's separate peak RSS.
 * @returns {Promise<object>} Container limit and lifetime peak in bytes, or explicit unavailable markers.
 */
async function containerMemory() {
  const values = {}
  for (const name of ['memory.max', 'memory.peak']) {
    try {
      values[name] = (await readFile(`/sys/fs/cgroup/${name}`, 'utf8')).trim()
    } catch (error) {
      if (!['ENOENT', 'ENOTDIR'].includes(error.code)) throw error
      values[name] = 'unavailable'
    }
  }
  return values
}

/**
 * Exercises the full publishing pipeline with a bounded Java heap and checks every control in the finished PDF.
 * The outer test budget includes conversion, extraction and cleanup around the ten-minute publishing budget.
 */
test('NIST SP 800-53: render the complete public catalog and assessment procedures', { timeout: 720_000 }, async (t) => {
  assert.ok(process.env.FOP_TOOLS, 'Set FOP_TOOLS to a tools file with Java, Saxon, Jing, FOP and fonts.')
  const started = performance.now()
  /** Verifies the exact upstream material before any tool can consume the fixture. */
  const provenance = JSON.parse(await readFile(join(fixture, 'provenance.json'), 'utf8'))
  for (const [name, expected] of Object.entries(provenance.files)) {
    const bytes = await readFile(join(fixture, name))
    assert.equal(bytes.length, expected.bytes, `${name}: upstream byte count changed`)
    assert.equal(createHash('sha256').update(bytes).digest('hex'), expected.sha256, `${name}: upstream SHA-256 changed`)
  }
  const source = inventory(await readFile(join(fixture, 'catalog.xml'), 'utf8'), true)
  for (const [name, count] of Object.entries(provenance.counts)) {
    assert.equal(name === 'baseControls' ? source.baseControls : source[name].length, count, `Pinned ${name} count`)
  }
  const tools = await readToolsFile(process.env.FOP_TOOLS, { javaInitialHeapMb: 128, javaMaxHeapMb: maximumHeapMb })
  const root = await mkdtemp(join(tmpdir(), 'sheetfed-nist-catalog-'))
  /** Removes generated documents and PDFs after success, assertion failures or cancellation. */
  t.after(async () => rm(root, { recursive: true, force: true }))
  /** Compares the complete test view with the source before trusting PDF-stage checks. */
  const document = join(root, 'catalog.docbook.xml')
  const transformed = await tools.transform(join(fixture, 'catalog-to-docbook.xsl'), join(fixture, 'catalog.xml'), document, AbortSignal.timeout(60_000))
  assert.equal(transformed.trim(), '', 'The fixture conversion must not report warnings.')
  const converted = inventory(await readFile(document, 'utf8'), false)
  for (const name of ['families', 'parameters', 'parts', 'paragraphs', 'inserts', 'resources', 'choices', 'citations']) {
    assert.deepEqual(converted[name], source[name], `Conversion must preserve every ${name} entry in order`)
  }
  assert.deepEqual(converted.controls.map(({ id, title }) => ({ id, title })),
    source.controls.map(({ id, title, label }) => ({ id, title: `${label} — ${title}` })), 'Every control and enhancement must retain its heading')
  t.diagnostic(`Verified ${source.controls.length} controls/enhancements, ${source.paragraphs.length} paragraphs and ${source.inserts.length} parameter insertions; Java maximum heap ${maximumHeapMb} MiB.`)

  /** Uses the public publishing API and disables the contents page so it cannot substitute for missing body headings. */
  const pdf = await publish({
    document: 'catalog.docbook.xml',
    page: { size: 'A4', margins: '20mm', numbers: true },
    styles: { parameters: { 'generate.toc': 'book nop' } },
    target: { type: 'pdf', date: '2026-12-09T00:00:00Z' }
  }, { fop: tools, root, policies: [], timeout: 600_000, signal: t.signal })
  const output = join(root, 'catalog.pdf')
  await writeFile(output, pdf)
  const { stdout: text } = await execute('pdftotext', ['-enc', 'UTF-8', '-eol', 'unix', output, '-'],
    { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 60_000, signal: t.signal })
  const pageCount = text.split('\f').length - 1
  assert.ok(pageCount > 1, 'The complete catalog must produce a multi-page PDF.')
  /** Removes layout whitespace and dash variants for independent checks of headings split across PDF lines. */
  const heading = (value) => value.normalize('NFKC').replace(/[\s\p{Pd}\u00ad]/gu, '').toLowerCase()
  const printed = heading(text)
  for (const { id, title, label } of source.controls) {
    assert.ok(printed.includes(heading(`${label} — ${title}`)), `PDF is missing the heading for ${id}`)
  }
  /** Checks substantive guidance from early, middle and late catalog families independently of Sheetfed's own PDF reader. */
  assert.deepEqual(Object.keys(source.samples).sort(), ['ac-1', 'ir-4', 'sr-12'])
  for (const [id, sample] of Object.entries(source.samples)) assert.ok(printed.includes(heading(sample)), `PDF is missing guidance from ${id}`)
  assert.ok(printed.includes(heading('National Institute of Standards and Technology')), 'The PDF must carry the NIST attribution.')
  t.diagnostic(JSON.stringify({ pages: pageCount, pdfBytes: pdf.length, elapsedSeconds: Number(((performance.now() - started) / 1000).toFixed(2)),
    javaMaxHeapMb: maximumHeapMb, nodePeakRssBytes: process.resourceUsage().maxRSS * 1024, container: await containerMemory() }))
})
