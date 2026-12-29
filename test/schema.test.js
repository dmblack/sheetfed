/** @file Checks the published schemas against real job validation, extension boundaries and packaged consumers. */
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import Ajv from 'ajv/dist/2020.js'
import addFormats from 'ajv-formats'
import core from '../schema/job.schema.json' with { type: 'json' }
import defaults from '../schema/default-job.schema.json' with { type: 'json' }
import { publishDocBook } from '../src/docbook.js'
import { checkNames, readStyles } from '../src/docbook/styles.js'
import { WATERMARK_PRESETS } from '../src/docbook/watermark.js'
import { isDocBook, validate } from '../src/job.js'
import { createMarkings } from '../src/markings/markings.js'
import { publish } from '../src/publish.js'

/** Compiles the standard dialect strictly, with format assertions and no remote loader or data modification. */
const ajv = new Ajv({ strict: true, allErrors: true })
addFormats(ajv)
ajv.addSchema(core, 'job.schema.json')
const checkCore = ajv.getSchema('job.schema.json')
const checkDefaults = ajv.compile(defaults)
const project = resolve(import.meta.dirname, '..')

/** Supplies the smallest valid job, allowing each fixture to replace specific fields. */
const html = (fields = {}) => ({ document: 'report.html', target: { type: 'pdf' }, ...fields })
/** Supplies the DocBook equivalent without needing tools or an actual source document for structural checks. */
const docbook = (fields = {}) => html({ document: 'report.xml', ...fields })

/** Checks a valid JSON fixture with both the schema and the relevant existing structural validators. */
function accept(job, profile = false) {
  const original = structuredClone(job)
  const check = profile ? checkDefaults : checkCore
  assert.equal(check(job), true, JSON.stringify(check.errors))
  assert.doesNotThrow(() => validate(job))
  if (isDocBook(job)) assert.doesNotThrow(() => readStyles(job.styles))
  if (profile) assert.doesNotThrow(() => createMarkings()(job.markings))
  assert.deepEqual(job, original, 'Authoring validation must not insert defaults or change the job.')
}

/** Checks a rejected schema fixture without relying on validator-specific diagnostic wording. */
function reject(job, profile = false) {
  const check = profile ? checkDefaults : checkCore
  assert.equal(check(job), false, `Schema accepted ${JSON.stringify(job)}`)
}

/** Keeps representative jobs and the checked-in example usable by authoring tools. */
test('schemas accept minimal jobs, the HTML example and declarative DocBook formatting', () => {
  accept(html())
  accept(docbook({ document: 'REPORT.DBK' }))
  accept(JSON.parse(readFileSync(join(project, 'examples/basic/job.json'))), true)
  accept(docbook({
    fonts: [{ family: 'Example', source: 'fonts/example.ttf', weight: '700', style: 'italic' }],
    page: { size: '210mm 297mm', margins: '20mm', numbers: true, parts: { annex: { orientation: 'landscape' } } },
    styles: {
      parameters: { 'body.font.master': 10, 'generate.index': true, 'section.autolabel': false },
      attributeSets: { 'table.cell.properties': { border: '0.5pt solid #999', padding: '2pt' } },
      roles: { phrase: { 'param:value': { 'font-style': 'italic' } }, para: { note: { color: '#123456' } } }
    },
    target: { type: 'pdf', date: '2024-02-29T00:00:00Z', attachments: [{ name: 'source.json', source: 'data/source.json' }] }
  }))
  accept(html({ fonts: [{ family: 'Variable', source: 'font.woff2', weight: '100 900', style: 'oblique 10deg' }] }))
})

/** Keeps both schemas and the runtime aligned on the closed set of DocBook presets. */
test('watermark presets are accepted only for DocBook jobs', () => {
  const presets = Object.keys(WATERMARK_PRESETS)
  assert.deepEqual(core.properties.watermark.enum, presets)
  for (const watermark of presets) {
    accept(docbook({ watermark }))
    accept(docbook({ watermark }), true)
    reject(html({ watermark }))
    assert.throws(() => validate(html({ watermark })), /DocBook/)
  }
  for (const watermark of ['sample', 'EXAMPLE', 'sample.png', ['DRAFT', 'SAMPLE'], null]) {
    reject(docbook({ watermark }))
    assert.throws(() => validate(docbook({ watermark })), /watermark must be one of/)
  }
})

/** Keeps both authoring schemas and runtime validation aligned on supported archival profiles. */
test('PDF/A profiles are accepted only for DocBook documents', () => {
  for (const conformance of ['PDF/A-1b', 'PDF/A-2b', 'PDF/A-3b']) {
    const target = { type: 'pdf', conformance }
    accept(docbook({ target }))
    accept(docbook({ target }), true)
    reject(html({ target }))
    assert.throws(() => validate(html({ target })), /DocBook/)
  }
  for (const conformance of ['PDF/A-1a', 'PDF/A-2u', 'PDF/A-4', true, null]) {
    const target = { type: 'pdf', conformance }
    reject(docbook({ target }))
    assert.throws(() => validate(docbook({ target })), /target.conformance must be/)
  }
})

/** Ensures typos, missing required fields and invalid nested values cannot silently pass authoring checks. */
test('schema and job validator reject malformed fields, types and dates', () => {
  const cases = [
    null, [], {}, { document: 'report.html' }, { target: { type: 'pdf' } }, html({ document: ' ' }),
    html({ marking: {} }), html({ metadata: 'none' }), html({ allowQuirksMode: 'yes' }),
    html({ fonts: [null] }), html({ fonts: [{ family: 'A', source: 'a', unknown: true }] }),
    html({ fonts: [{ family: 'A', source: 'a', weight: 400 }] }), html({ fonts: [{ family: 'A' }] }),
    html({ styles: [''] }), html({ scripts: [' '] }), html({ style: { 'bad-name': 'x' } }),
    html({ style: { goodName: '' } }), html({ markings: [] }), html({ page: { unknown: true } }),
    html({ page: { orientation: 'sideways' } }), html({ page: { margins: '1mm } body {}' } }),
    docbook({ page: { parts: { one: {} } } }), docbook({ page: { parts: { one: { orientation: 'sideways' } } } }),
    html({ target: { type: 'html' } }), html({ target: { type: 'pdf', conformance: 'PDF/A-2b' } }),
    html({ target: { type: 'pdf', date: '2026-02-30T00:00:00Z' } }),
    html({ target: { type: 'pdf', date: '2026-12-01T00:00:00.000Z' } }),
    html({ target: { type: 'pdf', date: '2026-12-01T00:00:00+00:00' } }),
    html({ target: { type: 'pdf', date: '2016-12-31T23:59:60Z' } }),
    html({ target: { type: 'pdf', attachments: [{ name: 'a' }] } })
  ]
  for (const job of cases) {
    reject(job)
    assert.throws(() => validate(job))
  }
})

/** Exercises the exact early DocBook checks, including the runtime's permitted empty scripts array. */
test('schema dispatch agrees with runtime engine-specific restrictions', async () => {
  accept(docbook({ scripts: [] }))
  accept(docbook({ document: 'chapter.XML' }))
  accept(html({ document: 'chapter.xhtml', styles: ['house.css'] }))
  reject(html({ page: { parts: {} } }))
  assert.throws(() => validate(html({ page: { parts: {} } })), /DocBook/)
  reject(html({ styles: { parameters: {} } }))
  assert.throws(() => validate(html({ styles: { parameters: {} } })))
  const cases = [
    { scripts: ['layout.js'] }, { style: {} }, { allowQuirksMode: false },
    { page: { border: 'none' } }, { page: { padding: '0' } },
    { fonts: [{ family: 'A', source: 'a.ttf', weight: '450' }] },
    { fonts: [{ family: 'A', source: 'a.ttf', style: 'oblique 10deg' }] }
  ]
  for (const fields of cases) {
    const job = docbook(fields)
    reject(job)
    await assert.rejects(publishDocBook(job, {
      /** No rejected fixture may get far enough to open its source document. */
      read() { throw new Error('Unexpected document read.') }
    }), /can only be used with an HTML document|must be named as FOP names/)
  }
})

/** Compares static style restrictions with the existing reader, including names, controls and resource settings. */
test('DocBook style schema rejects the unsupported forms and resource-loading settings', () => {
  const cases = [
    ['house.xsl'], null, { typo: {} }, { parameters: [] }, { parameters: { 'bad:name': 1 } },
    { parameters: { 'body.font.master': {} } }, { parameters: { 'body.font.master': 'x'.repeat(1001) } },
    { parameters: { 'body.font.master': '12\n' } }, { parameters: { 'body.font.master': '\ud800' } },
    { parameters: { 'bibliography.collection': '' } }, { parameters: { 'glossary.collection': 'local.xml' } },
    { parameters: { 'draft.watermark.image': 'draft.png' } }, { parameters: { 'use.extensions': false } },
    { attributeSets: { 'table.properties': { 'Font-Size': '9pt' } } },
    { attributeSets: { 'table.properties': { 'background-image': 'none' } } },
    { roles: { entry: { label: { color: 'red' } } } }, { roles: { phrase: { 'two words': { color: 'red' } } } },
    { roles: { phrase: { x: { color: 'URL (local.xml)' } } } },
    { roles: { phrase: { x: { color: 'fop-rgb-icc(1,2,3,profile)' } } } },
    { roles: { phrase: { x: { color: 'RGB-NAMED-COLOR(profile,name)' } } } }
  ]
  for (const styles of cases) {
    reject(docbook({ styles }))
    assert.throws(() => readStyles(styles))
  }
  accept(docbook({ styles: { parameters: { 'body.font.master': '😀' } } }))
})

/** Keeps custom marking modules possible while providing an accurate profile for the default implementation. */
test('default marking profile checks its fields without restricting core marking extensions', () => {
  const custom = html({ markings: { level: { code: 'local' }, custom: [1, 2] } })
  accept(custom)
  reject(custom, true)
  assert.throws(() => createMarkings()(custom.markings))
  for (const markings of [{}, { handling: 'Example' }, { classification: 'OFFICIAL', pages: { annex: { handling: 'Annex' } } }]) {
    accept(html({ markings }), true)
  }
  for (const markings of [
    { clasification: 'OFFICIAL' }, { pages: {} }, { classification: '' }, { classification: 'OFFICIAL\n' },
    { classification: 'x'.repeat(81) }, { classification: 'OFFICIAL', pages: { annex: {} } },
    { classification: 'OFFICIAL', pages: { annex: { classification: 'SECRET', extra: true } } }
  ]) {
    reject(html({ markings }), true)
    assert.throws(() => createMarkings()(markings))
  }
})

/** Checks page-name syntax against the actual composed marking output before any browser or file is opened. */
test('default marking profile refuses names that the publisher cannot compose', async () => {
  for (const name of ['auto', 'AUTO', 'invalid page', '9annex']) {
    const job = html({ markings: { classification: 'OFFICIAL', pages: { [name]: { classification: 'SECRET' } } } })
    reject(job, true)
    await assert.rejects(publish(job, {
      root: project, policies: [],
      /** These invalid names must fail before a publishing engine is requested. */
      browser() { throw new Error('Unexpected browser start.') }
    }), /invalid page names/)
  }
})

/** Makes the documented distinction between authoring validation and publish-time validation executable. */
test('schema success leaves resource existence, dynamic names, unique attachment names and code-unit limits to runtime', () => {
  accept(html({ document: 'missing.html' }))
  const names = docbook({ styles: { parameters: { 'not.a.real.parameter': 1 } } })
  accept(names)
  assert.equal(checkNames(readStyles(names.styles), { parameters: new Set(), attributeSets: new Set() }, new Set()).length, 1)
  const duplicate = html({ target: { type: 'pdf', attachments: [{ name: 'a', source: 'one' }, { name: 'a', source: 'two' }] } })
  assert.equal(checkCore(duplicate), true)
  assert.throws(() => validate(duplicate), /Duplicate attachment/)
  const longStyle = docbook({ styles: { parameters: { 'body.font.master': '😀'.repeat(501) } } })
  assert.equal(checkCore(longStyle), true)
  assert.throws(() => readStyles(longStyle.styles), /must be text/)
  const longMark = html({ markings: { classification: '😀'.repeat(41) } })
  assert.equal(checkDefaults(longMark), true)
  assert.throws(() => createMarkings()(longMark.markings), /Invalid markings/)
})

/** Rehearses the actual source-pack script and imports both exports from an offline installed package. */
test('npm package includes both schemas and exposes them without runtime validator dependencies', { skip: process.platform === 'win32' }, (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'sheetfed-schema-package-'))
  t.after(() => rmSync(folder, { recursive: true, force: true }))
  for (const file of ['src', 'schema', 'LICENSE', 'README.md', 'package.json']) cpSync(join(project, file), join(folder, file), { recursive: true })
  execFileSync('sh', [join(project, 'ci/pack.sh')], { cwd: folder, env: { ...process.env, SHEETFED_VERSION: '0.0.0-schema-test' } })
  const installed = join(folder, 'installed')
  execFileSync('npm', ['install', '--prefix', installed, '--offline', '--no-audit', '--no-fund', '--ignore-scripts',
    join(folder, 'dist/sheetfed-0.0.0-schema-test.tgz')], { stdio: 'pipe' })
  const output = execFileSync(process.execPath, ['--input-type=module', '-e', `
    /** Check the consumer-facing JSON exports without a schema validator installed beside the application. */
    import core from 'sheetfed/job.schema.json' with { type: 'json' }
    import defaults from 'sheetfed/default-job.schema.json' with { type: 'json' }
    console.log(JSON.stringify({ core, defaults }))
  `], { cwd: installed, encoding: 'utf8' })
  assert.deepEqual(JSON.parse(output), { core, defaults })
  /** The packaged runtime needs the preset files beside its DocBook module. */
  for (const name of Object.values(WATERMARK_PRESETS).filter((value) => value !== 'draft')) {
    assert.ok(existsSync(join(installed, 'node_modules/sheetfed/src/docbook/watermarks', `${name}.png`)))
  }
  assert.equal(existsSync(join(installed, 'node_modules/ajv')), false)
  assert.equal(existsSync(join(installed, 'node_modules/ajv-formats')), false)
})

/** Exercises the reusable authoring example's profile selection and refusal before opening job resources. */
test('authoring example checks default and custom marking jobs without publishing', (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'sheetfed-schema-example-'))
  t.after(() => rmSync(folder, { recursive: true, force: true }))
  const file = join(folder, 'job.json')
  writeFileSync(file, JSON.stringify(html({ markings: { level: 'local' } })))
  const script = join(project, 'examples/check-job.mjs')
  const custom = spawnSync(process.execPath, [script, file, '--core'], { encoding: 'utf8' })
  assert.equal(custom.status, 0, custom.stderr)
  assert.match(custom.stdout, /Publishing checks still apply/)
  assert.equal(spawnSync(process.execPath, [script, file]).status, 2)
  writeFileSync(file, JSON.stringify(docbook({ styles: ['code.xsl'] })))
  assert.equal(spawnSync(process.execPath, [script, file, '--core']).status, 2)
  assert.equal(spawnSync(process.execPath, [script, file, '--unknown']).status, 2)
})
