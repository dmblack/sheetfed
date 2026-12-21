// Run with: FOP_TOOLS=ci/tools.json npm test   (also needs pdftotext from Poppler)
// FOP_TOOLS is a tools file: JSON with the paths that fop() in src/fop.js takes, read by readToolsFile().
import assert from 'node:assert/strict'
import { execFile, execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { createServer } from 'node:http'
import { deflateSync } from 'node:zlib'
import { after, before, test } from 'node:test'
import { readLaidOutPages } from '../src/fo.js'
import { readToolsFile } from '../src/fop.js'
import { validate } from '../src/job.js'
import { readPdf } from '../src/pdf.js'
import { JobError, publish, publishWithLayout } from '../src/publish.js'

let root
let tools
before(async () => {
  assert.ok(process.env.FOP_TOOLS, 'Set FOP_TOOLS to a JSON file with the paths of the DocBook tools.')
  tools = await readToolsFile(process.env.FOP_TOOLS)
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
// An XSL stylesheet from the caller, which the run options give. Returns its path.
const style = (name, body) => {
  writeFileSync(join(root, name), `<xsl:stylesheet version="1.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform"
    xmlns:fo="http://www.w3.org/1999/XSL/Format" xmlns:d="http://docbook.org/ns/docbook">${body}</xsl:stylesheet>`)
  return join(root, name)
}
const run = (input, options = {}) => publish(input, { fop: tools, root, policies: [], ...options })
const pages = (pdf) => execFileSync('pdftotext', ['-eol', 'unix', '-layout', '-', '-'], { input: pdf }).toString().split('\f').slice(0, -1)
const lines = (page) => page.split('\n').map((line) => line.trim()).filter(Boolean)

/** Runs real Java subprocesses asynchronously so concurrent publishing tests do not serialize FOP. */
const execute = promisify(execFile)

/**
 * Uses the configured FOP jar with a private Java user.home, without changing any process environment variables.
 * The normal adapter still supplies validation, transformation, versions and fonts; only FOP's two calls are wrapped.
 * @param {string} home Existing private directory shared only by the jobs under test.
 * @returns {Promise<object>} Real DocBook tools whose FOP calls use that private home.
 */
async function fopWithHome(home) {
  const file = resolve(process.env.FOP_TOOLS)
  const configured = JSON.parse(await readFile(file, 'utf8'))
  /** Resolves relative tool paths by the same rule as readToolsFile(). */
  const local = (path) => /^\.\.?\//.test(path) ? join(dirname(file), path) : path
  const java = local(configured.java ?? 'java')
  const jar = local(configured.fop)
  assert.match(jar, /\.jar$/i, 'The cache tests need the FOP jar used by CI and the distributions.')
  /**
   * Runs the actual FOP jar with deterministic Java settings and an isolated cache location.
   * @param {string[]} args FOP command-line arguments.
   * @param {AbortSignal} [signal] Publishing cancellation signal.
   * @returns {Promise<string>} All FOP diagnostics, still checked by publishing's normal strict warning checks.
   */
  async function runFop(args, signal) {
    const { stdout, stderr } = await execute(java, [
      `-Duser.home=${home}`, '-Djava.awt.headless=true', '-Duser.timezone=UTC', '-Duser.language=en', '-Duser.country=',
      '-Dfile.encoding=UTF-8', '-Dstdout.encoding=UTF-8', '-Dstderr.encoding=UTF-8',
      '-Dorg.apache.commons.logging.Log=org.apache.commons.logging.impl.SimpleLog',
      '-Dorg.apache.commons.logging.simplelog.defaultlog=INFO', '-jar', jar, ...args
    ], { signal, encoding: 'utf8', maxBuffer: 10 * 1024 * 1024 })
    return `${stdout}${stderr}`.replace(/\r\n/g, '\n')
  }
  return {
    ...tools,
    /** Lays out the real FO using only this test's Java home. */
    layout: (input, config, output, signal) => runFop(['-c', config, '-fo', input, '-if', 'application/pdf', output], signal),
    /** Renders the real intermediate format with the same isolated Java home. */
    render: (input, config, output, signal) => runFop(['-c', config, '-ifin', input, '-pdf', output], signal)
  }
}

/** A damaged shared cache must not reject a valid document or be replaced, changed or deleted by publishing. */
test('DocBook publishing ignores a corrupt user font cache without changing it', { timeout: 120_000 }, async () => {
  const home = join(root, 'poisoned-home')
  const cache = join(home, '.fop', 'fop-fonts.cache')
  mkdirSync(dirname(cache), { recursive: true })
  const poison = Buffer.from('This is a deliberately invalid serialized font cache.\n')
  writeFileSync(cache, poison)
  const before = statSync(cache)
  const result = await publishWithLayout(job(article('<para xml:id="cache-text">A valid document ignores a damaged cache.</para>')),
    { fop: await fopWithHome(home), root, policies: [] })
  assert.equal(result.layout.pages.length, 1)
  assert.ok(result.layout.regions.some(({ id }) => id === 'cache-text'))
  assert.match(pages(result.pdf)[0], /A valid document ignores a damaged cache\./)
  const supplied = tools.fonts.find(({ family, style, weight }) => family === 'Liberation Serif' && style === 'normal' && weight === '400')
  const printed = result.resources.fonts.find(({ id }) => id === 'Liberation Serif,normal,400')
  assert.equal(printed.name, 'LiberationSerif')
  assert.equal(printed.sha256, createHash('sha256').update(readFileSync(supplied.path)).digest('hex'))
  assert.ok(printed.bytes.equals(readFileSync(supplied.path)))
  assert.ok(readFileSync(cache).equals(poison), 'Publishing must leave the existing cache bytes untouched.')
  const after = statSync(cache)
  for (const key of ['dev', 'ino', 'size', 'mtimeMs', 'ctimeMs']) assert.equal(after[key], before[key], `Cache ${key} changed.`)
})

/** Independent jobs may share an account while retaining their own supplied fonts, text and layout. */
test('concurrent DocBook jobs do not create a shared user font cache', { timeout: 120_000 }, async () => {
  const home = join(root, 'concurrent-home')
  mkdirSync(home)
  const isolated = await fopWithHome(home)
  const font = tools.fonts.find(({ family, style, weight }) => family === 'DejaVu Sans' && style === 'normal' && weight === '400')
  const fontBytes = readFileSync(font.path)
  const fontHash = createHash('sha256').update(fontBytes).digest('hex')
  const jobs = []
  for (const name of ['first', 'second']) {
    const folder = join(root, `concurrent-${name}`)
    mkdirSync(folder)
    writeFileSync(join(folder, 'document.xml'), article(`<para xml:id="${name}">The ${name} independent document.</para>`))
    writeFileSync(join(folder, 'supplied.ttf'), fontBytes)
    jobs.push({ name, folder, input: { document: 'document.xml', page: { size: 'A4', margins: '20mm', numbers: true },
      fonts: [{ family: 'Liberation Serif', source: 'supplied.ttf' }], target: { type: 'pdf' } } })
  }
  /** Starts both publishing operations together, with separate job roots and the same private Java user.home. */
  const results = await Promise.all(jobs.map(({ folder, input }) => publishWithLayout(input, { fop: isolated, root: folder, policies: [] })))
  for (const [index, result] of results.entries()) {
    const { name } = jobs[index]
    assert.equal(result.layout.pages.length, 1)
    assert.ok(result.layout.regions.some(({ id }) => id === name))
    assert.match(pages(result.pdf)[0], new RegExp(`The ${name} independent document\\.`))
    assert.doesNotMatch(pages(result.pdf)[0], new RegExp(`The ${name === 'first' ? 'second' : 'first'} independent document`))
    const printed = result.resources.fonts.find(({ id }) => id === 'Liberation Serif,normal,400')
    assert.equal(printed.name, 'DejaVuSans')
    assert.equal(printed.sha256, fontHash)
    assert.ok(printed.bytes.equals(fontBytes))
  }
  assert.equal(existsSync(join(home, '.fop', 'fop-fonts.cache')), false, 'Concurrent jobs must not create a shared font cache.')
})

/** Gives the Java publishing stages time to finish during concurrent browser tests. */
test('a DocBook article is published with its markings, page numbers and footnotes', { timeout: 90_000 }, async () => {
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

/** Repeated publication and explicit heap controls preserve the same bytes, including the PDF metadata. */
test('the same DocBook job with a date gives identical bytes with explicit heap settings', { timeout: 120_000 }, async () => {
  const input = job(article('<section><title>One</title><para>Same.<footnote><para>Note.</para></footnote></para></section>'), {
    markings: { classification: 'OFFICIAL' }, target: { type: 'pdf', date: '2020-01-02T03:04:05Z' }
  })
  const first = await run(input)
  assert.ok(first.equals(await run(input)))
  const limited = await readToolsFile(process.env.FOP_TOOLS, { javaInitialHeapMb: 64, javaMaxHeapMb: 512 })
  assert.ok(first.equals(await run(input, { fop: limited })))
  assert.doesNotMatch(first.toString('latin1'), /javaInitialHeapMb|javaMaxHeapMb|-Xms|-Xmx/)
  // FOP's dates, in the document information and its XMP metadata, are all the job's date.
  const text = first.toString('latin1')
  assert.match(text, /<dc:date>2020-01-02T03:04:05Z<\/dc:date>/)
  assert.doesNotMatch(text, /<(?:dc:date|xmp:\w+Date)>(?!2020-01-02T03:04:05Z)/)
  assert.doesNotMatch(text, /\/CreationDate \(D:(?!20200102030405Z)/)
})

/** A Java resource failure must retain its identity through the DocBook stage wrapper instead of blaming input. */
test('Java memory exhaustion remains a runtime failure through DocBook publishing', async () => {
  const failure = Object.assign(new Error('java.lang.OutOfMemoryError: Java heap space'), {
    code: 'ERR_JAVA_OUT_OF_MEMORY', output: 'java.lang.OutOfMemoryError: Java heap space\n'
  })
  const supplied = {
    ...tools,
    /** Supply stable tool identities without starting subprocesses unrelated to the failing transform. */
    async versions() { return { fop: 'Apache FOP 2.10', saxon: 'Saxon-HE 9.9', docbookXsl: '1.79.2', java: '21' } },
    /** Input validation succeeds before the controlled transform runs out of memory. */
    async validate() { return [] },
    /** Simulate the same typed resource failure produced by the real command adapter. */
    async transform() { throw failure }
  }
  await assert.rejects(run(job(article('<para>Resource failure.</para>')), { fop: supplied }), (error) => error === failure && !(error instanceof JobError))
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

test('a stylesheet cannot change the page, the markings or the page numbers', async () => {
  const pdf = await run(job(article('<para>Text.</para>'), { markings: { classification: 'OFFICIAL' } }), {
    stylesheets: [style('change.xsl', `<xsl:param name="page.width">100mm</xsl:param>
      <xsl:template name="header.table"><fo:block>UNOFFICIAL</fo:block></xsl:template>
      <xsl:template name="footer.table"><fo:block>No number</fo:block></xsl:template>`)]
  })
  assert.match(execFileSync('pdfinfo', ['-'], { input: pdf }).toString(), /Page size:\s+595\.28 x 841\.89/)
  const text = lines(pages(pdf)[0])
  assert.equal(text[0], 'OFFICIAL')
  assert.match(text.at(-1), /^OFFICIAL\s+1 ?\/ ?1$/)
})

test('pages of another size than the job asks for are refused', async () => {
  const regions = (kind) => `<fo:simple-page-master master-name="small-${kind}" page-width="100mm" page-height="150mm">
    <fo:region-body margin="21mm"/><fo:region-before region-name="xsl-region-before-${kind}" extent="21mm"/>
    <fo:region-after region-name="xsl-region-after-${kind}" extent="21mm"/></fo:simple-page-master>`
  const stylesheets = [style('small.xsl', `<xsl:template name="user.pagemasters">${['first', 'odd', 'even', 'blank'].map(regions).join('')}
      <fo:page-sequence-master master-name="small"><fo:repeatable-page-master-alternatives>
        <fo:conditional-page-master-reference master-reference="small-blank" blank-or-not-blank="blank"/>
        <fo:conditional-page-master-reference master-reference="small-first" page-position="first"/>
        <fo:conditional-page-master-reference master-reference="small-odd" odd-or-even="odd"/>
        <fo:conditional-page-master-reference master-reference="small-even" odd-or-even="even"/>
      </fo:repeatable-page-master-alternatives></fo:page-sequence-master></xsl:template>
      <xsl:template name="select.user.pagemaster">small</xsl:template>`)]
  await assert.rejects(run(job(article('<para>Text.</para>')), { stylesheets }), (error) => error instanceof JobError
    && /Every page must be the size that the job asks for:\n  page 1 is 100\.0 × 150\.0 mm, not 210\.0 × 297\.0 mm/.test(error.message))
})

test('parts that the job turns are printed on landscape pages, with their markings, and are in the layout', async () => {
  const row = (cells) => `<row>${cells.map((cell) => `<entry><para>${cell}</para></entry>`).join('')}</row>`
  const columns = Array.from({ length: 8 }, (_, at) => `column${at}`)
  const input = job(book(`<chapter xml:id="tall"><title>Portrait</title><para>${words(20)}</para></chapter>
    <appendix xml:id="wide"><title>Landscape</title><informaltable xml:id="grid"><tgroup cols="8"><tbody>${row(columns)}</tbody></tgroup></informaltable>
      <section xml:id="inside"><title>Inside</title><para>Still landscape.</para></section></appendix>
    <appendix xml:id="after"><title>Portrait again</title><para>Last.</para></appendix>`), {
    page: { size: 'A4', margins: '20mm', numbers: true, parts: { wide: { orientation: 'landscape' }, after: { orientation: 'portrait' } } },
    markings: { classification: 'OFFICIAL' }
  })
  const { pdf, layout } = await publishWithLayout(input, { fop: tools, root, policies: [] })
  const sizeOf = (id) => layout.pages[layout.regions.find((region) => region.id === id).page - 1]
  const portrait = [595.28, 841.89]
  const turned = (id) => [sizeOf(id).width, sizeOf(id).height].map((value) => Math.round(value * 100) / 100)
  assert.deepEqual(turned('tall'), portrait)
  assert.deepEqual(turned('wide'), [...portrait].reverse())
  assert.deepEqual(turned('inside'), [...portrait].reverse())
  assert.deepEqual(turned('after'), portrait)
  const grid = layout.regions.find((region) => region.id === 'grid')
  assert.ok(grid.x + grid.width <= 841.89 - 56 && grid.y + grid.height <= 595.28 - 56)
  // The marking and the page number are on the landscape page too, in its own top and bottom margins.
  const page = pages(pdf)[sizeOf('wide').page - 1]
  assert.equal(lines(page)[0], 'OFFICIAL')
  assert.match(lines(page).at(-1), /^OFFICIAL\s+\d+ ?\/ ?\d+$/)
})

test('only parts that start new pages can be turned', async () => {
  const document = book('<chapter xml:id="one"><title>One</title><section xml:id="part"><title>A</title><para>Text.</para></section></chapter>')
  const turn = (id) => ({ page: { size: 'A4', parts: { [id]: { orientation: 'landscape' } } } })
  await assert.rejects(run(job(document, turn('part'))), /page\.parts\.part: the document has no part with xml:id="part" that starts new pages/)
  await assert.rejects(run(job(document, turn('none'))), /page\.parts\.none: the document has no part/)
  await assert.rejects(run(job(document, { page: { parts: { one: { orientation: 'sideways' } } } })), /Invalid page\.parts\.one\.orientation/)
  assert.throws(() => validate({ document: 'document.html', page: { parts: {} }, target: { type: 'pdf' } }), /page\.parts can only be used with a DocBook document/)
})

test('ids that the DocBook XSL stylesheets would put on nothing have regions, and links to them work', async () => {
  // The DocBook XSL stylesheets make a named destination for every id, but put some ids on no element, and FOP makes
  // no destination for a table row's id.
  const ids = ['t', 'l', 'x', 'bold', 'outer', 'inner', 'f', 'fp', 'v', 'g', 'h', 'b', 'r1', 'r2', 'caption', 'p', 'm']
  const input = job(article(`<section xml:id="s"><title xml:id="t">Section</title>
    <para>A <link xml:id="l" linkend="s">link</link>, <link xml:id="x" xlink:href="https://example.invalid/">out</link>, <emphasis role="bold" xml:id="bold">bold</emphasis>,
      <emphasis xml:id="outer">outer <emphasis xml:id="inner">inner</emphasis></emphasis>.<footnote xml:id="f"><para xml:id="fp">Note.</para></footnote></para>
    <variablelist><varlistentry><term>Term</term><listitem xml:id="v"><para>Definition.</para></listitem></varlistentry></variablelist>
    <table><title xml:id="caption">Records</title><tgroup xml:id="g" cols="1"><thead xml:id="h"><row xml:id="r1"><entry>Head</entry></row></thead>
      <tbody xml:id="b"><row xml:id="r2"><entry>Cell</entry></row></tbody></tgroup></table>
    <formalpara><title>Formal</title><para xml:id="p">Para.</para></formalpara>
    <simplelist><member xml:id="m">Member</member></simplelist>
    <para>${ids.map((id) => `<link linkend="${id}">to ${id}</link>`).join(', ')}, <xref linkend="t"/>.</para></section>`).replace('<article ', '<article xmlns:xlink="http://www.w3.org/1999/xlink" '))
  const { pdf, layout } = await publishWithLayout(input, { fop: tools, root, policies: [] })
  assert.match(pages(pdf)[0], /Definition\.[^]*Cell[^]*Member[^]*to t, to l,[^]*to m, the section\scalled “Section”\./)
  assert.deepEqual(ids.filter((id) => !layout.regions.some((region) => region.id === id)), [])
  const printed = wordBoxes(pdf)
  const region = (id) => layout.regions.find((one) => one.id === id)
  for (const [id, word] of [['t', 'Section'], ['bold', 'bold,'], ['inner', 'inner.'], ['caption', 'Records'], ['m', 'Member'], ['fp', 'Note.']]) {
    assert.ok(printed.some((box) => box.word === word && box.page === region(id).page && contains(region(id), box, 4)), `${id} is around "${word}"`)
  }
})

test('the ids that Sheetfed adds are not ones that the document has', async () => {
  // The article gets an id for its marking, and an empty block at the end gets one for the page count.
  const pdf = await run(job(article('<para xml:id="sheetfed-part-1">One.</para><para xml:id="sheetfed-end">Two.</para>')))
  assert.match(lines(pages(pdf)[0]).at(-1), /^1 ?\/ ?1$/)
})

test('a page number or link to an id that is not in the document is refused', async () => {
  const stylesheets = [style('cite.xsl', '<xsl:template match="d:para"><fo:block>See page <fo:page-number-citation ref-id="nowhere"/>.</fo:block></xsl:template>')]
  await assert.rejects(run(job(article('<para>Text.</para>')), { stylesheets }), (error) => error instanceof JobError
    && /refer to an id that is not in the document:\n  <fo:page-number-citation> ref-id="nowhere"/.test(error.message))
})

test('a validator that fails without saying why does not pass the document', async () => {
  // Node stands in for Jing, with the "schema" as its script, which fails without a word.
  writeFileSync(join(root, 'silent.js'), 'process.exitCode = 1')
  const silent = await readToolsFile(process.env.FOP_TOOLS, { jing: process.execPath, docbookRng: join(root, 'silent.js') })
  await assert.rejects(run(job(article('<para>Text.</para>')), { fop: silent }), (error) => error.message === `${process.execPath} failed with exit code 1 and gave no reason.`)
})

test('text that a style prints in a margin is refused', async () => {
  const input = job(article('<para>Text.<footnote><para>Moved</para></footnote></para>'), { markings: { classification: 'OFFICIAL' } })
  const stylesheets = [style('margin.xsl', `<xsl:template match="d:footnote"><fo:block-container absolute-position="fixed" top="288mm" left="20mm"><fo:block>In the margin</fo:block></fo:block-container></xsl:template>`)]
  await assert.rejects(run(input, { stylesheets }), (error) => error instanceof JobError
    && /page 1 shows "In the margin\s*OFFICIAL\s*1 \/ 1" at the bottom, but should show only "OFFICIAL" and "1 \/ 1"/.test(error.message))
})

/** Each rejection gets its own deadline so concurrent Java startup cannot exhaust a shared case budget. */
test('invalid DocBook elements are refused with their validation location', async () => {
  await assert.rejects(run(job(article('<para>Text.</para><nonsense/>'))), (error) => error instanceof JobError
    && /document\.xml is not valid DocBook 5:\n  line \d+/.test(error.message))
})

/** Jing must reject unresolved ID references before transformation or rendering can proceed. */
test('DocBook references without a matching ID are refused', async () => {
  await assert.rejects(run(job(article('<para>See <xref linkend="nowhere"/>.</para>'))), (error) => error instanceof JobError
    && /not valid DocBook 5:\n  line \d+:\d+: error: IDREF "nowhere" without matching ID/.test(error.message))
})

/** A valid target ID still needs a usable cross-reference label from the DocBook stylesheets. */
test('DocBook cross-references without a usable generated label are refused', async () => {
  await assert.rejects(run(job(article('<para xml:id="p1">One.</para><para>See <xref linkend="p1"/>.</para>'))), (error) => error instanceof JobError
    && /The DocBook stylesheets reported problems:[^]*xref to/i.test(error.message))
})

/** Invalid caller stylesheet instructions must retain their transformation diagnostics. */
test('broken caller DocBook stylesheets are refused', async () => {
  await assert.rejects(run(job(article('<para>Text.</para>')), { stylesheets: [style('broken.xsl', '<xsl:template match="d:para"><xsl:nonsense/></xsl:template>')] }),
    (error) => error instanceof JobError && /The DocBook stylesheets failed:[^]*nonsense/.test(error.message))
})

/** Job scripts are an HTML capability and cannot enter the DocBook publishing path. */
test('job scripts are refused for DocBook documents', async () => {
  await assert.rejects(run(job(article('<para>Text.</para>'), { scripts: ['layout.js'] })), /scripts can only be used with an HTML document/)
})

/** An XML filename cannot make an XHTML root pass as a DocBook document. */
test('non-DocBook XML documents are refused', async () => {
  await assert.rejects(run(job('<html xmlns="http://www.w3.org/1999/xhtml"/>')), /must be DocBook 5/)
})

/** Declarative DocBook references may load supported images, but cannot load external text data. */
test('DocBook textdata references are refused', async () => {
  await assert.rejects(run(job(article('<para><inlinemediaobject><textobject><textdata fileref="x.txt"/></textobject></inlinemediaobject></para>'))),
    /refers to x\.txt\. Only images can be in the document/)
})

// Each word that Poppler finds on each page: [{ page, word, x, y, width, height }], in points from the top left.
const wordBoxes = (pdf) => execFileSync('pdftotext', ['-eol', 'unix', '-bbox', '-', '-'], { input: pdf }).toString().split('<page ').slice(1)
  .flatMap((page, index) => [...page.matchAll(/xMin="([\d.]+)" yMin="([\d.]+)" xMax="([\d.]+)" yMax="([\d.]+)">([^<]*)</g)]
    .map(([, x0, y0, x1, y1, word]) => ({ page: index + 1, word, x: Number(x0), y: Number(y0), width: x1 - x0, height: y1 - y0 })))
// Poppler's boxes are as high as the font's own, which differs a little from Sheetfed's line of glyphs.
const contains = (outer, inner, slack = 2) => inner.x >= outer.x - slack && inner.y >= outer.y - slack
  && inner.x + inner.width <= outer.x + outer.width + slack && inner.y + inner.height <= outer.y + outer.height + slack

test('the layout gives where each part with an id is printed, on each page', async () => {
  const input = job(article(`<section xml:id="s1"><title>One</title><para xml:id="p1">${words(900)}</para>
    <para xml:id="p2">Before <phrase xml:id="ph1">picked</phrase> after.</para>
    <informaltable><tgroup cols="2"><tbody><row><entry xml:id="c1"><para>same</para></entry><entry xml:id="c2"><para>same</para></entry></row></tbody></tgroup></informaltable>
    </section>`).replace('<article ', '<article xml:id="doc" '), { markings: { classification: 'OFFICIAL' } })
  const { pdf, layout, intermediate, glyphs, resources } = await publishWithLayout(input, { fop: tools, root, policies: [] })
  const count = pages(pdf).length
  assert.ok(count >= 2)
  // FOP's intermediate format has the same pages, and the structure map gives each piece of text its part.
  const laidOut = intermediate.toString('utf8')
  assert.match(laidOut, /^<\?xml[^>]*\?><document xmlns="http:\/\/xmlgraphics\.apache\.org\/fop\/intermediate"/)
  assert.equal(laidOut.match(/<page /g).length, count)
  const owner = (text) => layout.structure[new RegExp(`<text [^>]*foi:struct-ref="([^"]*)"[^>]*>[^<]*\\b${text}\\b`).exec(laidOut)[1]]
  assert.deepEqual([owner('picked'), owner('Before'), owner('word0')], ['ph1', 'p2', 'p1'])
  assert.ok(Object.values(layout.structure).every((id) => ['doc', 's1', 'p1', 'p2', 'ph1', 'c1', 'c2'].includes(id)))
  // Each character of each text has where its glyph is printed, in the text's own coordinates: the first glyph is
  // at the text's x, and each glyph is after the one before it.
  const texts = laidOut.split('<page ').slice(1).map((page) => [...page.matchAll(/<text ([^>]*)>([^<]*)<\/text>/g)])
  assert.equal(glyphs.length, count)
  glyphs.forEach((page, index) => {
    assert.equal(page.length, texts[index].length)
    page.forEach((positions, at) => {
      const [, attributes, text] = texts[index][at]
      assert.deepEqual(positions.map((glyph) => glyph === null), [...text].map((character) => /\s/u.test(character)), text)
      if (/^\S/u.test(text)) assert.equal(positions[0][0], Number(/(?:^|\s)x="(-?\d+)"/.exec(attributes)[1]), text)
      const placed = positions.filter(Boolean)
      placed.slice(1).forEach(([x], next) => assert.ok(x >= placed[next][0] + placed[next][1] - 2000, text))
    })
  })
  // The fonts are those that the text is printed in, as the intermediate format names them, with their files.
  const fontFile = (id) => tools.fonts.find(({ family, style, weight }) => `${family},${style},${weight}` === id).path
  assert.deepEqual(resources.fonts.map(({ id }) => id).sort(), ['Liberation Sans,normal,400', 'Liberation Sans,normal,700', 'Liberation Serif,normal,400'])
  for (const font of resources.fonts) {
    assert.deepEqual(font.bytes, await readFile(fontFile(font.id)))
    assert.equal(font.sha256, createHash('sha256').update(font.bytes).digest('hex'))
    assert.ok(laidOut.includes(`family="${font.family}"`))
  }
  assert.deepEqual(resources.fonts.map(({ name }) => name).sort(), ['LiberationSans', 'LiberationSans-Bold', 'LiberationSerif'])
  assert.deepEqual(resources.images, [])
  assert.equal(layout.pages.length, count)
  assert.deepEqual({ ...layout.pages[0], width: Math.round(layout.pages[0].width), height: Math.round(layout.pages[0].height) }, { page: 1, width: 595, height: 842, marking: null })
  const of = (id) => layout.regions.filter((region) => region.id === id)
  // The document, its section and the long paragraph continue onto the next page. Sheetfed's own ids are not given.
  assert.deepEqual(of('doc').map(({ page }) => page), Array.from({ length: count }, (_, at) => at + 1))
  assert.deepEqual(of('p1').map(({ page }) => page), [1, 2])
  assert.deepEqual(of('s1').map(({ page }) => page), Array.from({ length: count }, (_, at) => at + 1))
  assert.ok(layout.regions.every(({ id }) => ['doc', 's1', 'p1', 'p2', 'ph1', 'c1', 'c2'].includes(id)))
  // Each region is where Poppler finds its words, and each part's region is inside the one around it.
  const printed = wordBoxes(pdf)
  const [phrase] = of('ph1')
  const picked = printed.find(({ word }) => word === 'picked')
  assert.equal(phrase.page, picked.page)
  assert.ok(contains(phrase, picked) && phrase.width < 2 * picked.width, JSON.stringify({ phrase, picked }))
  const [p2] = of('p2')
  assert.ok(contains(p2, phrase) && p2.lines.length === 1)
  assert.ok(contains(of('s1').find(({ page }) => page === p2.page), p2))
  const first = printed.find(({ word }) => word === 'word0')
  assert.ok(contains(of('p1')[0].lines[0], first), JSON.stringify({ line: of('p1')[0].lines[0], first }))
  assert.ok(of('p1')[1].y < p2.y)
  // Cells with the same text are told apart.
  const [one] = of('c1')
  const [two] = of('c2')
  assert.ok(one.x + one.width <= two.x && Math.abs(one.y - two.y) < 1, JSON.stringify({ one, two }))
})

test('a PDF that does not have the text that FOP laid out is refused when the layout is asked for', async () => {
  // Two letters are swapped in the PDF, which the text check allows, because it ignores the order of letters.
  const swapping = {
    ...tools,
    render: async (input, config, output, signal) => {
      const text = await readFile(input, 'utf8')
      const changed = text.replace(/(<text [^>]*>)Lost sentence\.<\/text>/, '$1Lost sentenec.</text>')
      assert.notEqual(changed, text)
      await writeFile(`${input}.changed`, changed)
      return tools.render(`${input}.changed`, config, output, signal)
    }
  }
  const input = job(article(`<para xml:id="p1">${words(30)}</para><para>Lost sentence.</para>`))
  await assert.rejects(publishWithLayout(input, { fop: swapping, root, policies: [] }), (error) => error instanceof JobError
    && /does not match the pages that FOP laid out[^]*page 1 of the PDF does not have the same text as FOP's laid-out page, at "Lost sentence\."/.test(error.message))
  await assert.rejects(publishWithLayout({ document: 'page.html', target: { type: 'pdf' } }, { fop: tools, root }), /only be given for a DocBook document/)
})

// Whether any pixel inside a box of a page, in points from the top left, is close to a colour. pdftoppm writes a PPM
// at 72 pixels to the inch, so each pixel is a point.
const hasColour = (pdf, page, { x, y, width, height }, [red, green, blue]) => {
  const ppm = execFileSync('pdftoppm', ['-r', '72', '-f', String(page), '-l', String(page), '-'], { input: pdf, maxBuffer: 64 << 20 })
  const [header, across] = /^P6\s+(\d+)\s+\d+\s+255\s/.exec(ppm.toString('latin1', 0, 40))
  for (let row = Math.floor(y); row < y + height; row += 1) {
    for (let column = Math.floor(x); column < x + width; column += 1) {
      const at = header.length + 3 * (row * Number(across) + column)
      if (Math.abs(ppm[at] - red) + Math.abs(ppm[at + 1] - green) + Math.abs(ppm[at + 2] - blue) < 120) return true
    }
  }
  return false
}

test('styles set the DocBook XSL stylesheets\' parameters and attribute sets, and style roles', async () => {
  const input = job(article('<section><title>Heading</title><para xml:id="p1">Plain words and <phrase xml:id="ph1" role="other param">marked</phrase> words.</para></section>'), {
    styles: {
      parameters: { 'body.font.master': 14 },
      attributeSets: { 'section.title.level1.properties': { color: '#00c000' } },
      roles: { phrase: { param: { color: '#ff0000', 'font-style': 'italic' } } }
    }
  })
  const { pdf, layout } = await publishWithLayout(input, { fop: tools, root, policies: [] })
  const printed = wordBoxes(pdf)
  // The contents come first, so the last of each word is the one in the section.
  const box = (text) => printed.findLast(({ word }) => word === text)
  const [phrase] = layout.regions.filter(({ id }) => id === 'ph1')
  assert.ok(hasColour(pdf, 1, phrase, [255, 0, 0]))
  assert.ok(!hasColour(pdf, 1, box('Plain'), [255, 0, 0]))
  assert.ok(hasColour(pdf, 1, box('Heading'), [0, 192, 0]))
  // Poppler's boxes are about 1.28 times the size of the font.
  assert.ok(box('Plain').height > 16, JSON.stringify(box('Plain')))
  assert.match(pdf.toString('latin1'), /"styles":\{"parameters":\{"body\.font\.master":14\}/)
})

/**
 * Publishes a shared style fixture so validation and FOP rejection cases use the same document.
 * @param {object} styles Declarative styles, including intentionally invalid values.
 * @returns {Promise<Buffer>} The published PDF, unless validation or FOP rejects the styles.
 */
const styled = (styles) => run(job(article('<section><title>S</title><para>Text <phrase role="a">a</phrase>.</para></section>'), { styles }))

/** Checks declarative style names and structure separately from the FOP rendering diagnostics. */
test('styles that the DocBook XSL stylesheets do not have, or that Sheetfed sets, are refused', async () => {
  await assert.rejects(styled(['house.xsl']), /styles must be data[^]*An XSL stylesheet is code, so it cannot be named in the job/)
  await assert.rejects(styled({ parameters: { 'body.font.mastr': 10, 'page.width': '100mm' }, attributeSets: { 'nothing.properties': { color: 'red' } } }), (error) => error instanceof JobError
    && /styles\.parameters\.body\.font\.mastr is not a parameter of the DocBook XSL stylesheets[^]*styles\.parameters\.page\.width is set by Sheetfed[^]*styles\.attributeSets\.nothing\.properties is not an attribute set/.test(error.message))
  await assert.rejects(styled({ roles: { entry: { x: { color: 'red' } } } }), /styles\.roles cannot style <entry>/)
  await assert.rejects(styled({ roles: { phrase: { "it's": { color: 'red' } } } }), /"it's", which is not a role/)
  await assert.rejects(styled({ attributeSets: { 'table.properties': { 'Font-Size': '9pt' } } }), /"Font-Size", which is not the name of an XSL-FO property/)
  await assert.rejects(styled({ attributeSets: { 'table.properties': { color: { value: 'red' } } } }), /must be text, a number or true or false/)
})

/** Gives one real FOP rejection its own test deadline while retaining the exact diagnostic check. */
test('FOP refuses a style property that does not exist', async () => {
  await assert.rejects(styled({ roles: { phrase: { a: { colour: 'red' } } } }), /Invalid property encountered on "fo:inline": colour/)
})

/** Checks FOP's invalid-value diagnostic separately so two tool runs do not share one test deadline. */
test('FOP refuses a style property value it cannot use', async () => {
  await assert.rejects(styled({ attributeSets: { 'section.title.level1.properties': { 'font-size': 'huge' } } }), /Invalid property value[^]*huge/)
})

/** Refuses the reproduced outside-root bibliography before any publishing tool is started. */
test('a job cannot load an outside bibliography through declarative styles', async () => {
  const confined = join(root, 'confined-bibliography')
  mkdirSync(confined)
  const outside = join(root, 'outside-collection.xml')
  writeFileSync(outside, '<bibliography xmlns="http://docbook.org/ns/docbook"><biblioentry xml:id="outside"><title>Outside marker</title></biblioentry></bibliography>')
  writeFileSync(join(confined, 'document.xml'), article('<para>Inside.</para><bibliography><title>References</title><biblioentry xml:id="outside"><title/></biblioentry></bibliography>'))
  let started = false
  const tracked = {
    ...tools,
    /** Records whether the failure occurred before the first external tool call. */
    versions(signal) { started = true; return tools.versions(signal) }
  }
  await assert.rejects(run({
    document: 'document.xml', target: { type: 'pdf' },
    styles: { parameters: { 'bibliography.collection': pathToFileURL(outside).href } }
  }, { root: confined, fop: tracked }), (error) => error instanceof JobError
    && /styles\.parameters\.bibliography\.collection[^]*cannot be set in job styles/.test(error.message))
  assert.equal(started, false)
})

/** Overrides an upstream network default and verifies the server is never contacted by the job. */
test('upstream bibliography defaults cannot make a job fetch an external collection', async () => {
  let requests = 0
  /** A local collection makes any accidental resource fetch observable without external network access. */
  const server = createServer((request, response) => {
    requests += 1
    response.setHeader('Content-Type', 'application/xml')
    response.end('<bibliography xmlns="http://docbook.org/ns/docbook"><biblioentry xml:id="default"><title>Fetched default marker</title></biblioentry></bibliography>')
  })
  /** Wait until the test collection is available before starting the publisher. */
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  try {
    const collection = `http://127.0.0.1:${server.address().port}/collection.xml`
    const upstream = style('upstream-default.xsl', `<xsl:import href="${pathToFileURL(tools.stylesheet).href}"/><xsl:param name="bibliography.collection">${collection}</xsl:param>`)
    const input = job(article('<para>Inside.</para><bibliography><title>References</title><biblioentry xml:id="default"><title/></biblioentry></bibliography>'))
    await assert.rejects(run(input, { fop: { ...tools, stylesheet: upstream } }),
      (error) => error instanceof JobError && /No bibliography entry: default/.test(error.message))
    assert.equal(requests, 0)
  } finally {
    /** Release the collection server even if publishing or the assertion fails. */
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()))
  }
})

/** Keeps the explicit caller-code boundary: a trusted stylesheet may still read an external collection. */
test('a trusted caller stylesheet can explicitly supply a bibliography collection', async () => {
  const confined = join(root, 'trusted-bibliography')
  mkdirSync(confined)
  const outside = join(root, 'trusted-collection.xml')
  writeFileSync(outside, '<bibliography xmlns="http://docbook.org/ns/docbook"><biblioentry xml:id="trusted"><title>Trusted collection marker</title></biblioentry></bibliography>')
  writeFileSync(join(confined, 'document.xml'), article('<para>Inside.</para><bibliography><title>References</title><biblioentry xml:id="trusted"><title/></biblioentry></bibliography>'))
  const pdf = await run({ document: 'document.xml', target: { type: 'pdf' } }, {
    root: confined,
    stylesheets: [style('trusted-collection.xsl', `<xsl:param name="bibliography.collection">${pathToFileURL(outside).href}</xsl:param>`)]
  })
  assert.match(pages(pdf).join(''), /Trusted collection marker/)
})

/** Stops transformed graphics before FOP can load them, even when a stylesheet emits the reference. */
test('generated graphics must refer to an image supplied by the document', async () => {
  let formatted = false
  const tracked = {
    ...tools,
    /** Records whether an undeclared resource reached the formatter. */
    layout(...args) { formatted = true; return tools.layout(...args) }
  }
  await assert.rejects(run(job(article('<para>Inside.</para>')), {
    fop: tracked,
    stylesheets: [style('outside-graphic.xsl', '<xsl:template match="d:para"><fo:block><fo:external-graphic src="../outside.svg"/></fo:block></xsl:template>')]
  }), (error) => error instanceof JobError && /not an image supplied by the document/.test(error.message))
  assert.equal(formatted, false)
})

/** Refuses base-URI redirection before it can change how a staged image or collection is resolved. */
test('a document cannot redirect its resource base with xml:base', async () => {
  await assert.rejects(run(job(article('<para xml:base="file:///outside/">Inside.</para>'))),
    (error) => error instanceof JobError && /has xml:base[^]*Resolve resource paths before publishing/.test(error.message))
})

// A PNG image of one colour, made without a library.
function png(width, height, [red, green, blue]) {
  const crc = (bytes) => {
    let value = ~0
    for (const byte of bytes) {
      value ^= byte
      for (let bit = 0; bit < 8; bit += 1) value = (value >>> 1) ^ (0xedb88320 & -(value & 1))
    }
    return ~value >>> 0
  }
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data])
    const length = Buffer.alloc(4)
    length.writeUInt32BE(data.length)
    const check = Buffer.alloc(4)
    check.writeUInt32BE(crc(body))
    return Buffer.concat([length, body, check])
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width)
  header.writeUInt32BE(height, 4)
  header.set([8, 2, 0, 0, 0], 8)
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: width }, () => [red, green, blue]).flat())])
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', header),
    chunk('IDAT', deflateSync(Buffer.concat(Array.from({ length: height }, () => row)))), chunk('IEND', Buffer.alloc(0))])
}

test('images from the job folder are printed, with their text alternatives, and are in the layout', async () => {
  mkdirSync(join(root, 'pictures'), { recursive: true })
  writeFileSync(join(root, 'pictures/red.png'), png(40, 20, [255, 0, 0]))
  writeFileSync(join(root, 'pictures/blue.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="60" height="30"><rect width="60" height="30" fill="#0000ff"/></svg>')
  const input = job(article(`<para>Before.</para>
    <mediaobject xml:id="red"><alt>A red box</alt><imageobject><imagedata fileref="pictures/red.png"/></imageobject></mediaobject>
    <para>Inline <inlinemediaobject xml:id="blue"><alt>A blue box</alt><imageobject><imagedata fileref="pictures/blue.svg"/></imageobject></inlinemediaobject> image.</para>`))
  const { pdf, layout, intermediate, resources } = await publishWithLayout(input, { fop: tools, root, policies: [] })
  // The images are given by their paths, as the intermediate format names them.
  assert.deepEqual(resources.images.map(({ id, mediaType, bytes }) => [id, mediaType, bytes.length]),
    [['pictures/red.png', 'image/png', readFileSync(join(root, 'pictures/red.png')).length], ['pictures/blue.svg', 'image/svg+xml', readFileSync(join(root, 'pictures/blue.svg')).length]])
  assert.deepEqual([...intermediate.toString('utf8').matchAll(/<image [^>]*xlink:href="([^"]*)"/g)].map(([, href]) => href), ['pictures/red.png', 'pictures/blue.svg'])
  const [red] = layout.regions.filter(({ id }) => id === 'red')
  const [blue] = layout.regions.filter(({ id }) => id === 'blue')
  assert.deepEqual([red.width, red.height, blue.width, blue.height], [40, 20, 60, 30])
  assert.ok(hasColour(pdf, 1, { x: red.x + 5, y: red.y + 5, width: 30, height: 10 }, [255, 0, 0]))
  assert.ok(hasColour(pdf, 1, { x: blue.x + 5, y: blue.y + 5, width: 50, height: 20 }, [0, 0, 255]))
  assert.match(pdf.toString('latin1'), /\/Alt \(A red box\)/)
  assert.match(pdf.toString('latin1'), /"document":"document\.xml sha256:[0-9a-f]{64}","images":\["pictures\/red\.png sha256:[0-9a-f]{64}","pictures\/blue\.svg sha256:[0-9a-f]{64}"\]/)
})

/** Exercises inherited draft status across page breaks, a final override and a turned draft page. */
test('DocBook draft watermarks appear behind the right PDF pages and are exported with the layout', async () => {
  const figure = png(40, 20, [255, 0, 0])
  writeFileSync(join(root, 'sheetfed-draft.png'), figure)
  const paragraphs = Array.from({ length: 60 }, (_, index) => `<para>Draft paragraph ${index + 1}.</para>`).join('')
  const document = book(`
    <chapter xml:id="draft"><title>Draft chapter</title>${paragraphs}</chapter>
    <chapter xml:id="final" status="final"><title>Final chapter</title><para>Approved copy.</para></chapter>
    <appendix xml:id="wide"><title>Draft appendix</title>
      <mediaobject><alt>A red box</alt><imageobject><imagedata fileref="sheetfed-draft.png"/></imageobject></mediaobject>
    </appendix>`).replace('<book ', '<book status="draft" ')
  const input = job(document, {
    page: { size: 'A4', margins: '20mm', numbers: true, parts: { wide: { orientation: 'landscape' } } },
    markings: { classification: 'OFFICIAL' },
    styles: { parameters: { 'draft.mode': 'maybe' } }
  })
  const { pdf, layout, intermediate, resources } = await publishWithLayout(input, { fop: tools, root, policies: [] })

  /** Confirm the tools' image is distinct from a job image with the usual watermark filename. */
  const ordinary = resources.images.find(({ id }) => id === 'sheetfed-draft.png')
  const watermark = resources.images.find(({ id }) => id === 'sheetfed-draft-2.png')
  const stock = await readFile(join(dirname(tools.stylesheet), '..', 'images', 'draft.png'))
  assert.equal(resources.images.length, 2)
  assert.deepEqual(ordinary.bytes, figure)
  assert.equal(watermark.mediaType, 'image/png')
  assert.deepEqual(watermark.bytes, stock)
  assert.equal(watermark.sha256, createHash('sha256').update(stock).digest('hex'))
  assert.ok(pdf.toString('latin1').includes(`${watermark.id} sha256:${watermark.sha256}`))

  /** Compare the laid-out backgrounds with the images and margin text actually drawn in the PDF. */
  const [{ page: firstDraft }] = layout.regions.filter(({ id }) => id === 'draft')
  const [{ page: firstFinal }] = layout.regions.filter(({ id }) => id === 'final')
  const [{ page: landscape }] = layout.regions.filter(({ id }) => id === 'wide')
  assert.ok(firstFinal - firstDraft > 1)
  assert.ok(layout.pages[landscape - 1].width > layout.pages[landscape - 1].height)
  const laidOut = readLaidOutPages(intermediate.toString('utf8'), watermark.id)
  const printed = readPdf(pdf)
  const text = pages(pdf)
  for (const { page, height } of layout.pages) {
    const draft = page < firstFinal || page >= landscape
    assert.equal(laidOut[page - 1].watermarks, Number(draft), `intermediate page ${page}`)
    const images = printed.readItems(page - 1).filter(({ kind }) => kind === 'image')
    assert.equal(images.length, Number(draft) + Number(page === landscape), `PDF page ${page}`)
    if (draft) {
      const [{ bottom, top }] = images
      assert.ok(top - bottom > 200 && Math.abs(top + bottom - height) < 2, `centred background on PDF page ${page}`)
    }
    const pageLines = lines(text[page - 1])
    assert.equal(pageLines[0], 'OFFICIAL')
    assert.match(pageLines.at(-1), new RegExp(`^OFFICIAL\\s+${page} ?/ ?${layout.pages.length}$`))
  }
})

/** Publishes every preset through the library and inspects the actual PDF and exported PNG. */
for (const label of ['DRAFT', 'SAMPLE', 'COPY', 'CONFIDENTIAL', 'DO NOT COPY', 'DO NOT DISTRIBUTE']) {
  test(`DocBook watermark preset ${label} is printed and exported`, { timeout: 90_000 }, async () => {
    const section = '<chapter status="final"><title>Approved</title><para>Example content.</para></chapter>'
    const source = label === 'DO NOT DISTRIBUTE' ? book(section) : article('<para>Example content.</para>')
    const input = job(source, { watermark: label, styles: { parameters: { 'draft.mode': 'no' } } })
    const { pdf, intermediate, resources } = await publishWithLayout(input, { fop: tools, root, policies: [] })
    const name = label.toLowerCase().replaceAll(' ', '-')
    const id = `sheetfed-${name}.png`
    const asset = label === 'DRAFT'
      ? join(dirname(tools.stylesheet), '..', 'images', 'draft.png')
      : new URL(`../src/docbook/watermarks/${name}.png`, import.meta.url)
    const bytes = await readFile(asset)
    assert.deepEqual(resources.images, [{ id, mediaType: 'image/png', sha256: createHash('sha256').update(bytes).digest('hex'), bytes }])
    const laidOut = readLaidOutPages(intermediate.toString('utf8'), id)
    const printed = readPdf(pdf)
    if (label === 'DO NOT DISTRIBUTE') assert.ok(printed.pages.length > 1)
    assert.equal(laidOut.length, printed.pages.length)
    /** Check the PDF image and layout draw separately on every page, including title and final pages. */
    for (const [page, { height }] of printed.pages.entries()) {
      assert.equal(laidOut[page].watermarks, 1)
      const images = printed.readItems(page).filter(({ kind }) => kind === 'image')
      assert.equal(images.length, 1)
      const [{ top, bottom }] = images
      assert.ok(top - bottom > 200 && Math.abs(top + bottom - height) < 2)
    }
    assert.ok(pdf.toString('latin1').includes(`"watermark":"${label}"`))
  })
}

/** Simulates FOP dropping a background so the publisher must refuse the incomplete watermarked PDF. */
test('DocBook publishing refuses a missing preset watermark', async () => {
  const dropping = {
    ...tools,
    /** Runs real layout and removes the managed background from its intermediate output. */
    async layout(input, config, output, signal) {
      const diagnostics = await tools.layout(input, config, output, signal)
      const intermediate = await readFile(output, 'utf8')
      const changed = intermediate.replace(/<image [^>]*xlink:href="sheetfed-copy\.png"[^>]*\/>/, '')
      assert.notEqual(changed, intermediate)
      await writeFile(output, changed)
      return diagnostics
    }
  }
  const input = job(article('<para>Text for review.</para>'), { watermark: 'COPY' })
  await assert.rejects(run(input, { fop: dropping }), /page 1 has 0 COPY watermarks; expected 1/)
})

test('images that are outside the job folder, unknown, unsafe or without a text alternative are refused', async () => {
  const image = (fileref, alt = '<alt>An image</alt>') => job(article(`<mediaobject>${alt}<imageobject><imagedata fileref="${fileref}"/></imageobject></mediaobject>`))
  writeFileSync(join(root, 'plain.txt'), 'Not an image.')
  writeFileSync(join(root, 'outside.svg'), '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"><image xlink:href="file:///etc/hostname"/><rect style="fill: url(other.svg#x)"/></svg>')
  writeFileSync(join(root, 'words.svg'), '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script><text>Words</text></svg>')
  writeFileSync(join(root, 'ok.png'), png(4, 4, [0, 0, 0]))
  await assert.rejects(run(image('../secret.png')), /refers to "\.\.\/secret\.png"\. Name an image in the job folder by its path/)
  await assert.rejects(run(image('/etc/secret.png')), /refers to "\/etc\/secret\.png"/)
  await assert.rejects(run(image('https://example.invalid/x.png')), /refers to "https:\/\/example\.invalid\/x\.png"/)
  await assert.rejects(run(image('plain.txt')), /plain\.txt is not a PNG, JPEG, GIF or SVG image/)
  await assert.rejects(run(image('missing.png')), /missing\.png/)
  await assert.rejects(run(image('outside.svg')), (error) => error instanceof JobError
    && /outside\.svg refers to "file:\/\/\/etc\/hostname"[^]*outside\.svg refers to another file in style/.test(error.message))
  await assert.rejects(run(image('words.svg')), /words\.svg has <script>[^]*words\.svg has text, which Sheetfed cannot check/)
  await assert.rejects(run(image('ok.png', '')), /An image has no text alternative\. Give each mediaobject and inlinemediaobject an <alt>/)
  await assert.rejects(run(job(article('<mediaobject><alt>A</alt><imageobject><imagedata fileref="ok.png" format="linespecific"/></imageobject></mediaobject>'))),
    /format="linespecific", which puts the text of another file in the document/)
})

// It publishes four times.
test('FOP is given only the fonts that the job and the tools supply, and the fonts it used are given', { timeout: 90_000 }, async () => {
  const body = article('<para>Plain, <emphasis>leaning</emphasis> and <emphasis role="bold">heavy</emphasis>.</para>')
  // A family that was not supplied is refused, even with another family after it that FOP would use instead.
  await assert.rejects(run(job(body, { styles: { parameters: { 'body.font.family': 'Not Supplied, Liberation Serif' } } })),
    (error) => error instanceof JobError && /names fonts that are not in the job's fonts or the tools' fonts:\n {2}Not Supplied$/.test(error.message))
  // Generic families are printed with Sheetfed's default fonts, which must be supplied too.
  const generic = await publishWithLayout(job(body, { styles: { parameters: { 'body.font.family': 'serif' } } }), { fop: tools, root, policies: [] })
  assert.ok(generic.resources.fonts.some(({ id }) => id === 'Liberation Serif,normal,400'))
  // A style of a family that was not supplied is refused, not printed in another style.
  const upright = await readToolsFile(process.env.FOP_TOOLS, { fonts: tools.fonts.filter(({ style }) => style !== 'italic') })
  await assert.rejects(run(job(body), { fop: upright }), (error) => error instanceof JobError &&
    error.message.includes('No font was supplied for Liberation Serif in italic, weight 400. Add it to the job\'s fonts or the tools\' fonts.'))
  // A job's font replaces the tools' font with the same family, style and weight.
  const sans = tools.fonts.find(({ family, style, weight }) => family === 'DejaVu Sans' && style === 'normal' && weight === '400')
  mkdirSync(join(root, 'fonts'), { recursive: true })
  writeFileSync(join(root, 'fonts/replacement.ttf'), readFileSync(sans.path))
  const replaced = await publishWithLayout(job(body, { fonts: [{ family: 'Liberation Serif', source: 'fonts/replacement.ttf', weight: '400' }] }), { fop: tools, root, policies: [] })
  const serif = replaced.resources.fonts.find(({ id }) => id === 'Liberation Serif,normal,400')
  assert.deepEqual([serif.name, serif.sha256], ['DejaVuSans', createHash('sha256').update(readFileSync(sans.path)).digest('hex')])
  assert.match(execFileSync('pdffonts', ['-'], { input: replaced.pdf }).toString(), /\+DejaVuSans\s/)
  // Weights and styles must be ones that FOP has.
  await assert.rejects(run(job(body, { fonts: [{ family: 'Liberation Serif', source: 'fonts/replacement.ttf', weight: 'heavy' }] })),
    (error) => error instanceof JobError && /fonts\[0\]\.weight must be normal, bold or 100 to 900, not heavy/.test(error.message))
  await assert.rejects(readToolsFile(process.env.FOP_TOOLS, { fonts: [{ family: 'Liberation Serif', path: sans.path, style: 'slanted' }] }), /fonts\[0\]\.style must be normal, italic or oblique/)
  await assert.rejects(readToolsFile(process.env.FOP_TOOLS, { fonts: [{ family: 'Liberation Serif' }] }), /fonts\[0\] needs a path/)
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
