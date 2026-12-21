/** @file Regression checks for resource access through declarative DocBook styling and generated FO. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { checkFoResources } from '../src/docbook/resources.js'
import { readStyles } from '../src/docbook/styles.js'
import { JobError } from '../src/job.js'

/** A private staging URL with an encoded space, as movable installations can have. */
const BASE = 'file:///staged%20job/document/'

/**
 * Wraps a fragment in well-formed FO for the resource check, without invoking a formatter.
 * @param {string} fragment FO elements to inspect.
 * @param {string[]} images Declared paths staged for this job.
 * @returns {void}
 */
function check(fragment, images = []) {
  checkFoResources(`<fo:root xmlns:fo="http://www.w3.org/1999/XSL/Format" xmlns:svg="http://www.w3.org/2000/svg"
    xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:fox="http://xmlgraphics.apache.org/fop/extensions">${fragment}</fo:root>`, images, BASE)
}

/** Confirms that resource selection and secondary output are rejected independently of path spelling. */
test('declarative styles cannot select external collections, generated assets or output files', () => {
  const settings = [
    ['bibliography.collection', 'file:///outside/collection.xml'],
    ['bibliography.collection', '../collection.xml'],
    ['glossary.collection', 'https://example.invalid/terms.xml'],
    ['target.database.document', 'olinkdb.xml'],
    ['collect.xref.targets', 'yes'],
    ['targets.filename', '../written.xml'],
    ['base.dir', '../'],
    ['admon.graphics.path', '../icons/'],
    ['callout.graphics', true],
    ['draft.watermark.image', '/outside/draft.png'],
    ['img.src.path', '../'],
    ['keep.relative.image.uris', true],
    ['highlight.xslthl.config', 'file:///outside/highlighting.xml'],
    ['use.extensions', true]
  ]
  for (const [name, value] of settings) {
    assert.throws(() => readStyles({ parameters: { [name]: value } }), JobError, name)
  }
})

/** Exercises resource properties through both property entry points, including alternate function spelling. */
test('attribute sets and roles cannot supply resource properties or colour profiles', () => {
  for (const properties of [
    { 'background-image': '../outside.png' },
    { background: 'url(../outside.png)' },
    { src: 'file:///outside/image.svg' },
    { color: 'fop-rgb-named-color(0,0,0,profile,../profile.icc,colour)' },
    { color: 'fop-rgb-icc(0,0,0,profile,../profile.icc,0,0,0)' },
    { color: 'RGB-ICC (0, 0, 0, outside)' },
    { 'border-color': 'URL (../outside)' }
  ]) {
    assert.throws(() => readStyles({ attributeSets: { 'para.properties': properties } }), JobError)
    assert.throws(() => readStyles({ roles: { phrase: { marked: properties } } }), JobError)
  }
  assert.throws(() => readStyles({ parameters: { 'table.frame.border.color': 'rgb-icc(0,0,0,outside)' } }), JobError)
})

/** Preserves normal typography, colours, lengths and literal XML escaping inputs. */
test('ordinary declarative formatting still produces literal settings', () => {
  assert.deepEqual(readStyles({
    parameters: { 'body.font.master': 10, 'toc.section.depth': 2, 'ulink.show': false },
    attributeSets: { 'table.cell.properties': { padding: '2pt', border: '0.5pt solid #999' } },
    roles: { phrase: { marked: { color: '#1f3864', 'font-family': 'Liberation Serif', 'font-style': 'italic' } } }
  }), {
    parameters: { 'body.font.master': '10', 'toc.section.depth': '2', 'ulink.show': '0' },
    attributeSets: { 'table.cell.properties': { padding: '2pt', border: '0.5pt solid #999' } },
    roles: { phrase: { marked: { color: '#1f3864', 'font-family': 'Liberation Serif', 'font-style': 'italic' } } }
  })
})

/** Accepts the URL forms emitted by DocBook for explicitly staged images and ordinary hyperlinks. */
test('generated FO can use declared images and external hyperlinks', () => {
  const images = ['images/logo.png']
  check('<fo:external-graphic src="images/logo.png"/>', images)
  check('<fo:external-graphic src="url(file:///staged%20job/document/images/logo.png)"/>', images)
  check('<fo:external-graphic src="url(&quot;images/logo.png&quot;)"/>', images)
  check('<fo:block background-image="none"/>')
  check('<fo:basic-link external-destination="url(https://example.invalid/)">A link</fo:basic-link>')
  check('<fo:external-graphic src="images/logo.png" fox:alt-text="An example of url(...)"/>', images)
  /** Java's file:/ drive URLs and Node's file:/// drive URLs identify the same staged Windows image. */
  checkFoResources('<fo:root><fo:external-graphic src="url(file:/C:/staged%20job/document/images/logo.png)"/></fo:root>',
    images, 'file:///C:/staged%20job/document/')
})

/** Allows only the staged watermark name and only as a page body's background. */
test('the managed watermark is limited to page body backgrounds', () => {
  const draft = 'sheetfed-draft.png'
  const body = `<fo:region-body background-image="url(${draft})"/>`
  const master = `<fo:simple-page-master master-name="body-draft">${body}</fo:simple-page-master>`
  assert.deepEqual(checkFoResources(master, [], BASE, draft), new Set(['body-draft']))
  assert.throws(() => checkFoResources(master, [], BASE), JobError)
  assert.throws(() => checkFoResources(body, [], BASE, draft), JobError)
  assert.throws(() => checkFoResources(`<fo:external-graphic src="${draft}"/>`, [], BASE, draft), JobError)
  assert.throws(() => checkFoResources(master.replace(draft, `../${draft}`), [], BASE, draft), JobError)
})

/** Rejects traversal, outside files, network URLs and undeclared local images before formatting. */
test('generated FO cannot ask the formatter to open an undeclared resource', () => {
  for (const source of ['../outside.png', 'file:///outside/image.png', 'https://example.invalid/image.png', 'missing.png', 'url(&quot;../outside.png&quot;)']) {
    assert.throws(() => check(`<fo:external-graphic src="${source}"/>`, ['images/logo.png']), JobError, source)
    assert.throws(() => check(`<fo:block background-image="${source}"/>`, ['images/logo.png']), JobError, source)
  }
  assert.throws(() => check('<fo:block color="fop-rgb-named-color(0,0,0,profile,../outside.icc,colour)"/>'), JobError)
})

/** Keeps inline vectors self-contained while refusing their independent image and style loading routes. */
test('inline foreign graphics cannot load another file or execute active content', () => {
  const fragments = [
    '<svg:image href="file:///outside/image.png"/>',
    '<svg:image xlink:href="https://example.invalid/image.png"/>',
    '<svg:rect style="fill: url(../outside.svg#paint)"/>',
    '<svg:style>@import "../outside.css";</svg:style>',
    '<svg:style>rect { fill: url(../outside.svg#paint); }</svg:style>',
    '<svg:script/>',
    '<svg:rect onclick="run()"/>',
    '<svg:use href="#local" xml:base="file:///outside/image.svg"/>'
  ]
  for (const fragment of fragments) {
    assert.throws(() => check(`<fo:instream-foreign-object>${fragment}</fo:instream-foreign-object>`), JobError)
  }
  check('<fo:instream-foreign-object><svg:use href="#local"/><svg:rect fill="url(#paint)"/></fo:instream-foreign-object>')
  check('<fo:instream-foreign-object fox:alt-text="An example of url(...)"><svg:desc>A diagram of url(...)</svg:desc><svg:rect/></fo:instream-foreign-object>')
})
