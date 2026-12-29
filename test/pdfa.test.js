/** @file Exercises PDF/A generation and final validation with real FOP and veraPDF installations. */
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { after, before, test } from 'node:test'
import { promisify } from 'node:util'
import { readToolsFile } from '../src/fop.js'
import { publish } from '../src/publish.js'

/** Executes the Sheetfed CLI without invoking a shell. */
const execute = promisify(execFile)
const options = { timeout: 180_000, skip: !process.env.VERAPDF_JAR }
const target = { type: 'pdf', date: '2020-01-02T03:04:05Z', conformance: 'PDF/A-3b' }
const job = { document: 'document.xml', target }
const outputs = new Map()
let root
let fop

/** Creates a private fixture and the real publishing tools once for the independent integration checks. */
before(async () => {
  if (!process.env.VERAPDF_JAR) return
  assert.ok(process.env.FOP_TOOLS, 'Set FOP_TOOLS to the DocBook tools file.')
  root = await mkdtemp(join(tmpdir(), 'sheetfed-pdfa-test-'))
  await writeFile(join(root, 'document.xml'), '<?xml version="1.0"?><article xmlns="http://docbook.org/ns/docbook" version="5.0" xml:lang="en"><title>Archival test</title><para>Text for an independently checked archival document.</para></article>')
  fop = await readToolsFile(process.env.FOP_TOOLS, { veraPdf: process.env.VERAPDF_JAR })
})

/** Removes the private documents and tool configuration even when a validation check fails. */
after(async () => { if (root) await rm(root, { recursive: true, force: true }) })

/** Give each profile its own deadline while validating actual FOP output with veraPDF. */
for (const conformance of ['PDF/A-1b', 'PDF/A-2b', 'PDF/A-3b']) {
  test(`validates a real ${conformance} PDF`, options, async () => {
    const pdf = await publish({ ...job, target: { ...target, conformance } }, { fop, root, policies: [] })
    assert.match(pdf.toString('latin1'), /<xmp:CreateDate>2020-01-02T03:04:05Z<\/xmp:CreateDate>/)
    assert.ok(pdf.subarray(0, 5).equals(Buffer.from('%PDF-')))
    outputs.set(conformance, pdf)
  })
}

/** Confirms that PDF/A metadata and file identifiers honor a fixed publication date. */
test('a fixed publication date reproduces PDF/A bytes', options, async () => {
  assert.ok(outputs.has('PDF/A-3b'), 'The PDF/A-3b profile must have been published successfully.')
  assert.deepEqual(await publish(job, { fop, root, policies: [] }), outputs.get('PDF/A-3b'))
})

/** Refuses a syntactically intact PDF whose finisher changes the requested profile identifier. */
test('PDF/A validation runs after the last finisher', options, async () => {
  const finisher = {
    name: 'damage',
    /**
     * Changes only the archival part in XMP while leaving the PDF offsets and syntax intact.
     * @param {Buffer} pdf Original PDF.
     * @returns {Buffer} PDF with a contradictory archival profile identifier.
     */
    run(pdf) {
      const text = pdf.toString('latin1')
      assert.match(text, /<pdfaid:part>3<\/pdfaid:part>/)
      return Buffer.from(text.replace('<pdfaid:part>3</pdfaid:part>', '<pdfaid:part>2</pdfaid:part>'), 'latin1')
    }
  }
  await assert.rejects(publish(job, { fop, root, policies: [], finishers: [finisher] }), /veraPDF/)
})

/** Refuses a PDF/A job before rendering if the independent validator is not configured. */
test('PDF/A requires an independent validator', options, async () => {
  const missing = await readToolsFile(process.env.FOP_TOOLS)
  await assert.rejects(publish(job, { fop: missing, root, policies: [] }), /requires veraPDF/)
})

/** Exercises profile selection and final validation through the actual command-line entry point. */
test('the CLI publishes and validates PDF/A', options, async () => {
  const toolsFile = resolve(process.env.FOP_TOOLS)
  const settings = JSON.parse(await readFile(toolsFile, 'utf8'))
  /**
   * Resolves a tools-file-relative path against its original directory.
   * @param {unknown} path Tool configuration value.
   * @returns {unknown} Absolute path or the unchanged value.
   */
  const local = (path) => typeof path === 'string' && /^\.\.?\//.test(path) ? resolve(dirname(toolsFile), path) : path
  for (const [name, value] of Object.entries(settings)) {
    settings[name] = name === 'fonts' ? value.map((font) => ({ ...font, path: local(font.path) })) : local(value)
  }
  settings.veraPdf = resolve(process.env.VERAPDF_JAR)
  await writeFile(join(root, 'tools.json'), JSON.stringify(settings))
  await writeFile(join(root, 'job.json'), JSON.stringify(job))
  await execute(process.execPath, [resolve('src/cli.js'), join(root, 'job.json'), join(root, 'out.pdf'), '--tools', join(root, 'tools.json')])
  assert.ok((await readFile(join(root, 'out.pdf'))).subarray(0, 5).equals(Buffer.from('%PDF-')))
})

/** Updates the RDF-wrapped Dublin Core date created by a DocBook information block. */
test('a fixed date replaces the RDF date in PDF/A metadata', options, async () => {
  await writeFile(join(root, 'book.xml'), '<book xmlns="http://docbook.org/ns/docbook" version="5.0" xml:lang="en"><info><title>Archival book</title></info><chapter><title>Chapter</title><para>Text.</para></chapter></book>')
  const book = await publish({ document: 'book.xml', target: { ...target, conformance: 'PDF/A-2b' } }, { fop, root, policies: [] })
  assert.match(book.toString('latin1'), /<dc:date>\s*<rdf:Seq>\s*<rdf:li>2020-01-02T03:04:05Z<\/rdf:li>/)
  assert.equal((await readFile(join(root, 'document.xml'), 'utf8')).includes('Archival test'), true)
})
