// Run with: FOP_TOOLS=ci/tools.json npm test   (also needs pdftotext from Poppler)
// FOP_TOOLS is a JSON file with the paths that fop() in src/fop.js takes.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { fop } from '../src/fop.js'
import { JobError, publish } from '../src/publish.js'

let root
let tools
before(() => {
  assert.ok(process.env.FOP_TOOLS, 'Set FOP_TOOLS to a JSON file with the paths of the DocBook tools.')
  tools = fop(JSON.parse(readFileSync(process.env.FOP_TOOLS, 'utf8')))
  root = mkdtempSync(join(tmpdir(), 'sheetfed-docbook-test-'))
})
after(() => root && rmSync(root, { recursive: true, force: true }))

const DOCBOOK = 'xmlns="http://docbook.org/ns/docbook" version="5.0" xml:lang="en"'
const article = (body) => `<?xml version="1.0" encoding="UTF-8"?><article ${DOCBOOK}><title>A small document</title>${body}</article>`
const book = (body) => `<?xml version="1.0" encoding="UTF-8"?><book ${DOCBOOK}><title>A book</title>${body}</book>`
const words = (count, from = 0) => Array.from({ length: count }, (_, at) => `word${from + at}`).join(' ')
const job = (document, extra = {}) => {
  writeFileSync(join(root, 'document.xml'), document)
  return { document: 'document.xml', page: { size: 'A4', margins: '20mm', numbers: true }, target: { type: 'pdf' }, ...extra }
}
const style = (name, body) => {
  writeFileSync(join(root, name), `<xsl:stylesheet version="1.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform"
    xmlns:fo="http://www.w3.org/1999/XSL/Format" xmlns:d="http://docbook.org/ns/docbook">${body}</xsl:stylesheet>`)
  return name
}
const run = (input, options = {}) => publish(input, { fop: tools, root, policies: [], ...options })
const pages = (pdf) => execFileSync('pdftotext', ['-layout', '-', '-'], { input: pdf }).toString().split('\f').slice(0, -1)
const lines = (page) => page.split('\n').map((line) => line.trim()).filter(Boolean)

test('a DocBook article is published with its markings, page numbers and footnotes', async () => {
  const pdf = await run(job(article(`<section><title>One</title><para>The first paragraph.<footnote><para>A note at the bottom.</para></footnote></para></section>`), {
    markings: { classification: 'OFFICIAL' }, target: { type: 'pdf', date: '2026-12-01T00:00:00Z' }
  }))
  const [page, ...rest] = pages(pdf)
  assert.equal(rest.length, 0)
  const text = lines(page)
  assert.equal(text[0], 'OFFICIAL')
  assert.match(text.at(-1), /^OFFICIAL\s+1 ?\/ ?1$/)
  assert.ok(text.some((line) => /The first paragraph\.1/.test(line)))
  assert.ok(text.some((line) => /A note at the bottom\.$/.test(line)))
  const info = execFileSync('pdfinfo', ['-isodates', '-'], { input: pdf }).toString()
  assert.match(info, /CreationDate:\s+2026-12-01T00:00:00(Z|\+00)/)
  assert.match(info, /Producer:\s+Sheetfed \S+; Apache FOP \d/)
  assert.match(pdf.toString('latin1'), /\/Sheetfed \(\{"sheetfed":"[^"]+","tools":"Apache FOP [^"]+; Saxon[^"]+; DocBook XSL [^"]+; Java [^"]+","document":"document\.xml sha256:[0-9a-f]{64}"/)
})

// It publishes twice, so it can take longer than other tests when every test runs at once.
test('the same DocBook job with a date gives identical bytes', { timeout: 90_000 }, async () => {
  const input = job(article('<section><title>One</title><para>Same.<footnote><para>Note.</para></footnote></para></section>'), {
    markings: { classification: 'OFFICIAL' }, target: { type: 'pdf', date: '2020-01-02T03:04:05Z' }
  })
  const first = await run(input)
  assert.ok(first.equals(await run(input)))
  // FOP's dates, in the document information and its XMP metadata, are all the job's date.
  const text = first.toString('latin1')
  assert.match(text, /<dc:date>2020-01-02T03:04:05Z<\/dc:date>/)
  assert.doesNotMatch(text, /<(?:dc:date|xmp:\w+Date)>(?!2020-01-02T03:04:05Z)/)
  assert.doesNotMatch(text, /\/CreationDate \(D:(?!20200102030405Z)/)
})

test('each part of a book can have its own marking, and its pages show it', async () => {
  const pdf = await run(job(book(`<chapter><title>Usual</title><para>${words(20)}</para></chapter>
    <chapter security="annex"><title>Annex</title><para>${words(20, 20)}</para><section security="annex"><title>Same</title><para>Inside.</para></section></chapter>
    <appendix><title>Usual again</title><para>Last.</para></appendix>`), {
    markings: { classification: 'OFFICIAL', pages: { annex: { classification: 'OFFICIAL: Sensitive', handling: 'Example handling' } } }
  }))
  assert.equal(lines(pages(pdf).find((page) => /word0 /.test(page)))[0], 'OFFICIAL')
  const annex = pages(pdf).find((page) => /word20 /.test(page))
  assert.deepEqual(lines(annex).slice(0, 2), ['OFFICIAL: Sensitive', 'Example handling'])
  // pdftotext puts the page number on a line of its own, between or beside the marking's two lines.
  assert.match(lines(annex).slice(-3).join(' | '), /^OFFICIAL: Sensitive( \| |\s+)\d+\/\d+( \| |\s+)Example handling$|^OFFICIAL: Sensitive \| Example handling\s+\d+\/\d+$/)
  assert.equal(lines(pages(pdf).find((page) => /Last\./.test(page)))[0], 'OFFICIAL')
})

test('markings that the pages cannot show as asked are refused before publishing', async () => {
  const markings = { classification: 'OFFICIAL', pages: { annex: { classification: 'OFFICIAL: Sensitive' } } }
  await assert.rejects(run(job(book(`<chapter security="annex"><title>A</title><section security="other"><title>B</title><para>x</para></section></chapter>`), { markings })),
    (error) => error instanceof JobError && /<section> is marked "other" inside a part marked "annex"/.test(error.message))
  await assert.rejects(run(job(book(`<chapter security="secret"><title>A</title><para>x</para></chapter>`), { markings })),
    /<chapter> uses the marking "secret", which the job's markings.pages does not have/)
  await assert.rejects(run(job(book(`<chapter><title>A</title><para>x</para></chapter>`), { markings })),
    /markings.pages.annex is not used/)
})

test('a style cannot change the page, the markings or the page numbers', async () => {
  const pdf = await run(job(article('<para>Text.</para>'), {
    markings: { classification: 'OFFICIAL' },
    styles: [style('change.xsl', `<xsl:param name="page.width">100mm</xsl:param>
      <xsl:template name="header.table"><fo:block>UNOFFICIAL</fo:block></xsl:template>
      <xsl:template name="footer.table"><fo:block>No number</fo:block></xsl:template>`)]
  }))
  assert.match(execFileSync('pdfinfo', ['-'], { input: pdf }).toString(), /Page size:\s+595\.28 x 841\.89/)
  const text = lines(pages(pdf)[0])
  assert.equal(text[0], 'OFFICIAL')
  assert.match(text.at(-1), /^OFFICIAL\s+1 ?\/ ?1$/)
})

test('pages of another size than the job asks for are refused', async () => {
  const regions = (kind) => `<fo:simple-page-master master-name="small-${kind}" page-width="100mm" page-height="150mm">
    <fo:region-body margin="21mm"/><fo:region-before region-name="xsl-region-before-${kind}" extent="21mm"/>
    <fo:region-after region-name="xsl-region-after-${kind}" extent="21mm"/></fo:simple-page-master>`
  const input = job(article('<para>Text.</para>'), {
    styles: [style('small.xsl', `<xsl:template name="user.pagemasters">${['first', 'odd', 'even', 'blank'].map(regions).join('')}
      <fo:page-sequence-master master-name="small"><fo:repeatable-page-master-alternatives>
        <fo:conditional-page-master-reference master-reference="small-blank" blank-or-not-blank="blank"/>
        <fo:conditional-page-master-reference master-reference="small-first" page-position="first"/>
        <fo:conditional-page-master-reference master-reference="small-odd" odd-or-even="odd"/>
        <fo:conditional-page-master-reference master-reference="small-even" odd-or-even="even"/>
      </fo:repeatable-page-master-alternatives></fo:page-sequence-master></xsl:template>
      <xsl:template name="select.user.pagemaster">small</xsl:template>`)]
  })
  await assert.rejects(run(input), (error) => error instanceof JobError
    && /Every page must be 210\.0 × 297\.0 mm, the size that the job asks for:\n  page 1 is 100\.0 × 150\.0 mm/.test(error.message))
})

test('the ids that Sheetfed adds are not ones that the document has', async () => {
  // The article gets an id for its marking, and an empty block at the end gets one for the page count.
  const pdf = await run(job(article('<para xml:id="sheetfed-part-1">One.</para><para xml:id="sheetfed-end">Two.</para>')))
  assert.match(lines(pages(pdf)[0]).at(-1), /^1 ?\/ ?1$/)
})

test('a page number or link to an id that is not in the document is refused', async () => {
  const input = job(article('<para>Text.</para>'), { styles: [style('cite.xsl', '<xsl:template match="d:para"><fo:block>See page <fo:page-number-citation ref-id="nowhere"/>.</fo:block></xsl:template>')] })
  await assert.rejects(run(input), (error) => error instanceof JobError
    && /refer to an id that is not in the document:\n  <fo:page-number-citation> ref-id="nowhere"/.test(error.message))
})

test('a validator that fails without saying why does not pass the document', async () => {
  const silent = fop({ ...JSON.parse(readFileSync(process.env.FOP_TOOLS, 'utf8')), jing: 'false' })
  await assert.rejects(run(job(article('<para>Text.</para>')), { fop: silent }), /false failed with exit code 1 and gave no reason/)
})

test('text that a style prints in a margin is refused', async () => {
  const input = job(article('<para>Text.<footnote><para>Moved</para></footnote></para>'), {
    markings: { classification: 'OFFICIAL' },
    styles: [style('margin.xsl', `<xsl:template match="d:footnote"><fo:block-container absolute-position="fixed" top="288mm" left="20mm"><fo:block>In the margin</fo:block></fo:block-container></xsl:template>`)]
  })
  await assert.rejects(run(input), (error) => error instanceof JobError
    && /page 1 shows "In the margin\s*OFFICIAL\s*1 \/ 1" at the bottom, but should show only "OFFICIAL" and "1 \/ 1"/.test(error.message))
})

test('invalid DocBook, broken links and settings for HTML are refused', async () => {
  await assert.rejects(run(job(article('<para>Text.</para><nonsense/>'))), (error) => error instanceof JobError
    && /document\.xml is not valid DocBook 5:\n  line \d+/.test(error.message))
  await assert.rejects(run(job(article('<para>See <xref linkend="nowhere"/>.</para>'))), (error) => error instanceof JobError
    && /not valid DocBook 5:\n  line \d+:\d+: error: IDREF "nowhere" without matching ID/.test(error.message))
  await assert.rejects(run(job(article('<para xml:id="p1">One.</para><para>See <xref linkend="p1"/>.</para>'))), (error) => error instanceof JobError
    && /The DocBook stylesheets reported problems:[^]*xref to/i.test(error.message))
  await assert.rejects(run(job(article('<para>Text.</para>'), { styles: [style('broken.xsl', '<xsl:template match="d:para"><xsl:nonsense/></xsl:template>')] })),
    (error) => error instanceof JobError && /The DocBook stylesheets failed:[^]*nonsense/.test(error.message))
  await assert.rejects(run(job(article('<para>Text.</para>'), { scripts: ['layout.js'] })), /scripts can only be used with an HTML document/)
  await assert.rejects(run(job('<html xmlns="http://www.w3.org/1999/xhtml"/>')), /must be DocBook 5/)
  await assert.rejects(run(job(article('<para><inlinemediaobject><imageobject><imagedata fileref="x.png"/></imageobject></inlinemediaobject></para>'))),
    /refers to x\.png\. Files that the document refers to are not supported yet/)
})

test('text that is missing from the finished PDF is refused', async () => {
  // FOP lays the pages out, then a sentence is taken out of its laid-out pages before the PDF is made.
  const damaging = {
    ...tools,
    render: async (input, config, output, signal) => {
      const text = await readFile(input, 'utf8')
      const damaged = text.replace(/<text [^>]*>Lost sentence\.<\/text>/, '')
      assert.notEqual(damaged, text)
      await writeFile(input, damaged)
      return tools.render(input, config, output, signal)
    }
  }
  const input = job(article(`<para>${words(30)}</para><para>Lost sentence.</para><para>${words(30, 30)}</para>`))
  await assert.rejects(run(input, { fop: damaging }), (error) => error instanceof JobError
    && /Some text in the finished PDF is missing[^]*<block[^>]*> "Lost sentence\." is missing/.test(error.message))
})
