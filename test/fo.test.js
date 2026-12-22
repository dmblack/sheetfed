// Checks the reader for the XSL-FO that Sheetfed gives FOP and for FOP's laid-out pages. No tools are needed.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fixSpaces } from '../src/docbook.js'
import { addTurnedPageMasters, findBrokenReferences, readExpectedText, readLaidOutPages, readXml, removeLostDestinations, retargetReferences } from '../src/fo.js'

const FO = 'xmlns:fo="http://www.w3.org/1999/XSL/Format"'

test('the XML reader reads tags, attributes, text and entities in order', () => {
  const parts = []
  readXml(`<?xml version="1.0"?><!-- note --><a x="1 &amp; 2" y='&lt;'>one &#x41;&#66;<b/>two</a>`, {
    open: (name, attributes) => parts.push(['open', name, attributes]),
    text: (text) => parts.push(['text', text]),
    close: (name) => parts.push(['close', name])
  })
  assert.deepEqual(parts, [
    ['open', 'a', { x: '1 & 2', y: '<' }], ['text', 'one AB'], ['open', 'b', {}], ['close', 'b'], ['text', 'two'], ['close', 'a']
  ])
})

test('the XML reader gives where an attribute can be added to each tag', () => {
  const source = '<a><b x="1"/><c>text</c></a>'
  const places = []
  readXml(source, { open: (name, attributes, at) => places.push(source.slice(0, at) + ' NEW' + source.slice(at)) })
  assert.deepEqual(places, ['<a NEW><b x="1"/><c>text</c></a>', '<a><b x="1" NEW/><c>text</c></a>', '<a><b x="1"/><c NEW>text</c></a>'])
})

test('the XML reader refuses what it cannot read safely', () => {
  const read = (source) => () => readXml(source, {})
  assert.throws(read('<!DOCTYPE a [<!ENTITY x "y">]><a/>'), /DTD/)
  assert.throws(read('<a>&x;</a>'), /unknown entity/)
  assert.throws(read('<a><b></a>'), /does not match/)
  assert.throws(read('<a>'), /not closed/)
  assert.throws(read('<a x=1/>'), /unexpected format/)
  assert.throws(read('text<a/>'), /outside the root/)
})

test('the expected text is each tagged element\'s own text, without headers, footers or markers', () => {
  const fo = `<fo:root ${FO}><fo:layout-master-set><fo:simple-page-master master-name="m"/></fo:layout-master-set>
    <fo:page-sequence master-reference="m"><fo:title>Not printed</fo:title>
      <fo:static-content flow-name="xsl-region-before"><fo:block>OFFICIAL</fo:block></fo:static-content>
      <fo:flow flow-name="xsl-region-body"><fo:block id="intro">First <fo:inline>bold</fo:inline> and
        <fo:wrapper>wrapped</fo:wrapper> text.<fo:marker marker-class-name="t">Running head</fo:marker></fo:block>
        <fo:block>   </fo:block></fo:flow></fo:page-sequence></fo:root>`
  assert.deepEqual(readExpectedText(fo), [
    ['inline in intro', 'bold', []],
    ['block in intro', 'First  and\n        wrapped text.', []]
  ])
})

/** Reads page identity and counts the managed background independently of ordinary images. */
test('the laid-out pages give each page\'s sequence, master, starting ids and watermark count', () => {
  const intermediate = `<document><header/><page-sequence><page index="0" page-master-name="first"><content><id name="a"/><text>x</text></content></page>
    <page index="1" page-master-name="odd-draft"><content><id name="b"/><id name="c"/>
      <image xlink:href="sheetfed-draft.png"/><image xlink:href="figures/chart.png"/></content></page></page-sequence>
    <page-sequence><page index="2"><content/></page></page-sequence><trailer/></document>`
  assert.deepEqual(readLaidOutPages(intermediate, 'sheetfed-draft.png'), [
    { sequence: 0, master: 'first', ids: ['a'], watermarks: 0 },
    { sequence: 0, master: 'odd-draft', ids: ['b', 'c'], watermarks: 1 },
    { sequence: 1, master: '', ids: [], watermarks: 0 }
  ])
})

test('turned page masters have the width and height swapped, and refer to each other', () => {
  const fo = `<fo:root><fo:layout-master-set><fo:simple-page-master master-name="body-odd" page-width="210mm" page-height="297mm" margin-top="0pt">
    <fo:region-body/></fo:simple-page-master><fo:page-sequence-master master-name="body"><fo:repeatable-page-master-alternatives>
    <fo:conditional-page-master-reference master-reference="body-odd" odd-or-even="odd"/></fo:repeatable-page-master-alternatives>
    </fo:page-sequence-master></fo:layout-master-set><fo:page-sequence master-reference="body"/></fo:root>`
  const turned = addTurnedPageMasters(fo, 't.')
  assert.ok(turned.startsWith(fo.slice(0, fo.indexOf('</fo:layout-master-set>'))))
  assert.match(turned, /<fo:simple-page-master master-name="t\.body-odd" page-width="297mm" page-height="210mm" margin-top="0pt">/)
  assert.match(turned, /<fo:page-sequence-master master-name="t\.body">[^]*master-reference="t\.body-odd"[^]*<\/fo:layout-master-set><fo:page-sequence master-reference="body"\/>/)
  assert.throws(() => addTurnedPageMasters('<fo:root/>', 't.'), /no page masters/)
})

test('spaces that can shrink or grow are fixed at their optimum', () => {
  assert.equal(
    fixSpaces('<fo:block space-before.optimum="1em" space-before.minimum="0.8em" space-before.maximum="1.2em" space-after.optimum="2pt" space-after.minimum="0pt">'),
    '<fo:block space-before.optimum="1em" space-before.minimum="1em" space-before.maximum="1em" space-after.optimum="2pt" space-after.minimum="2pt">')
  assert.equal(fixSpaces('<fo:block space-before="3pt">text</fo:block>'), '<fo:block space-before="3pt">text</fo:block>')
})

test('page numbers and links to an id that the XSL-FO does not have are found', () => {
  const fo = `<fo:root xmlns:fo="http://www.w3.org/1999/XSL/Format"><fo:block id="here">
    <fo:page-number-citation ref-id="here"/><fo:page-number-citation-last ref-id="gone"/>
    <fo:basic-link internal-destination="lost">x</fo:basic-link><fo:basic-link internal-destination="lost">y</fo:basic-link></fo:block></fo:root>`
  assert.deepEqual(findBrokenReferences(fo), ['<fo:page-number-citation-last> ref-id="gone"', '<fo:basic-link> internal-destination="lost"'])
})

test('named destinations for ids that no element has are removed, however the namespace is declared', () => {
  const fox = 'xmlns:fox="http://xmlgraphics.apache.org/fop/extensions"'
  const fo = `<fo:root xmlns:fo="http://www.w3.org/1999/XSL/Format" ${fox}><fo:block id="kept">
    <fox:destination internal-destination="kept"/><fox:destination internal-destination="lost"/>
    <fox:destination ${fox} internal-destination="lost"/><fox:destination ${fox} internal-destination="kept"/></fo:block></fo:root>`
  assert.equal(removeLostDestinations(fo), `<fo:root xmlns:fo="http://www.w3.org/1999/XSL/Format" ${fox}><fo:block id="kept">
    <fox:destination internal-destination="kept"/>
    <fox:destination ${fox} internal-destination="kept"/></fo:block></fo:root>`)
})

test('links and page numbers to ids that the XSL-FO has no place for go to the nearest element around them', () => {
  const parents = new Map([['section', null], ['title', 'section'], ['body', 'table'], ['table', 'section'], ['row', 'body']])
  const fo = `<fo:block id="section"><fo:table><fo:table-body><fo:table-row id="row"/></fo:table-body></fo:table>
    <fo:basic-link internal-destination="title">a</fo:basic-link><fo:page-number-citation ref-id="row"/>
    <fo:basic-link internal-destination="section">b</fo:basic-link><fo:page-number-citation ref-id="unknown"/>
    <fox:destination internal-destination="title"/></fo:block>`
  assert.equal(retargetReferences(fo, parents), `<fo:block id="section"><fo:table><fo:table-body><fo:table-row id="row"/></fo:table-body></fo:table>
    <fo:basic-link internal-destination="section">a</fo:basic-link><fo:page-number-citation ref-id="section"/>
    <fo:basic-link internal-destination="section">b</fo:basic-link><fo:page-number-citation ref-id="unknown"/>
    <fox:destination internal-destination="title"/></fo:block>`)
})
