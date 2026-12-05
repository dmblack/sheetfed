import { spawn } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

/**
 * Optional launcher for the tools that publish DocBook: Java, Saxon, Jing, the DocBook XSL stylesheets, the
 * DocBook schema and Apache FOP. Sheetfed never looks for them. Each path is given by the caller.
 *
 * java        Java command. Default: java, found on the PATH.
 * saxon       Saxon HE jar file.
 * jing        Jing command.
 * fop         FOP command.
 * docbookXsl  Folder of the DocBook XSL stylesheets for DocBook 5, with fo/docbook.xsl inside.
 * docbookRng  DocBook 5 RELAX NG schema.
 * fonts       The font files that FOP may use, besides the job's: a list of { family, path, weight, style }. weight
 *             is normal, bold or 100 to 900, and style is normal, italic or oblique; both are normal if not given.
 *             FOP is given these fonts and the job's, and no others: it does not look for fonts on the computer, so
 *             a document that uses a font in neither list is refused.
 *
 * Returns the functions Sheetfed calls. Each runs one tool and returns its messages, or throws if it fails.
 */
export function fop({ java = 'java', saxon, jing, fop: command, docbookXsl, docbookRng, fonts = [] } = {}) {
  for (const [name, value] of Object.entries({ saxon, jing, fop: command, docbookXsl, docbookRng })) {
    if (typeof value !== 'string' || !value) throw new Error(`The FOP tools need a path for ${name}.`)
  }
  if (!Array.isArray(fonts)) throw new Error('The FOP tools\' fonts must be a list.')
  return {
    stylesheet: join(docbookXsl, 'fo', 'docbook.xsl'),
    fonts: fonts.map((font, index) => fontFile(font, `fonts[${index}]`)),
    async versions(signal) {
      const saxonVersion = (await run(java, ['-cp', saxon, 'net.sf.saxon.Transform', '-t', '-?'], signal, { check: false })).output.match(/Saxon\S* \S+/)?.[0]
      const fopVersion = (await run(command, ['-version'], signal)).match(/FOP Version \S+/)?.[0]
      const docbookVersion = (await readFile(join(docbookXsl, 'VERSION.xsl'), 'utf8')).match(/<fm:Version>([^<]+)</)?.[1]
      const javaVersion = (await run(java, ['-version'], signal)).match(/version "([^"]+)"/)?.[1]
      if (!saxonVersion || !fopVersion || !docbookVersion || !javaVersion) throw new Error('Cannot find the version of Saxon, FOP, DocBook XSL or Java.')
      return { fop: fopVersion.replace('FOP Version', 'Apache FOP'), saxon: saxonVersion, docbookXsl: docbookVersion, java: javaVersion }
    },
    // Returns the problems that Jing finds, or none. Jing exits with 1 when it finds problems, so a failure that
    // gives no problems is an error, not a valid document.
    async validate(file, signal) {
      const { output, code } = await run(jing, [docbookRng, file], signal, { check: false })
      const problems = output.split('\n').filter((line) => line.trim())
      if (code !== 0 && !problems.length) throw new Error(`${jing} failed with exit code ${code} and gave no reason.`)
      return problems
    },
    transform: (stylesheet, input, output, signal) => run(java, ['-cp', saxon, 'net.sf.saxon.Transform', `-s:${input}`, `-xsl:${stylesheet}`, `-o:${output}`], signal),
    layout: (input, config, output, signal) => run(command, ['-c', config, '-fo', input, '-if', 'application/pdf', output], signal),
    render: (input, config, output, signal) => run(command, ['-c', config, '-ifin', input, '-pdf', output], signal)
  }
}

// Checks one of the tools' fonts and returns it with its weight and style as FOP names them.
function fontFile(font, name) {
  if (font === null || typeof font !== 'object' || Array.isArray(font)) throw new Error(`The FOP tools' ${name} must be an object.`)
  const unknown = Object.keys(font).filter((key) => !['family', 'path', 'weight', 'style'].includes(key))
  if (unknown.length) throw new Error(`The FOP tools' ${name} has unknown settings: ${unknown.join(', ')}.`)
  for (const key of ['family', 'path']) {
    if (typeof font[key] !== 'string' || !font[key].trim()) throw new Error(`The FOP tools' ${name} needs a ${key}.`)
  }
  const weight = fontWeight(font.weight)
  const style = font.style ?? 'normal'
  if (!weight) throw new Error(`The FOP tools' ${name}.weight must be normal, bold or 100 to 900.`)
  if (!['normal', 'italic', 'oblique'].includes(style)) throw new Error(`The FOP tools' ${name}.style must be normal, italic or oblique.`)
  return { family: font.family, path: font.path, weight, style }
}

// A font weight as FOP names it: 100 to 900, with normal as 400 and bold as 700. Returns undefined for others.
export function fontWeight(value = 'normal') {
  const weight = { normal: '400', bold: '700' }[value] ?? String(value)
  return /^[1-9]00$/.test(weight) ? weight : undefined
}

// Runs a command and returns what it wrote, standard output then standard error. It stops the command if signal
// is aborted. With check, a command that fails throws an error with its output. Without check, it returns
// { output, code }.
function run(command, args, signal, { check = true } = {}) {
  return new Promise((resolve, reject) => {
    // The same language and time zone everywhere, so that messages can be read and the same job gives the same bytes.
    const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'], signal, env: { ...process.env, LC_ALL: 'C.UTF-8', TZ: 'UTC' } })
    const out = []
    const err = []
    child.stdout.on('data', (chunk) => out.push(chunk))
    child.stderr.on('data', (chunk) => err.push(chunk))
    child.on('error', (error) => reject(error.name === 'AbortError' ? signal.reason : new Error(`Cannot run ${command}: ${error.message}`)))
    child.on('close', (code) => {
      const output = Buffer.concat([...out, ...err]).toString('utf8')
      if (check && code !== 0) {
        reject(Object.assign(new Error(`${command} failed:\n${output.trim().split('\n').slice(-20).join('\n')}`), { output }))
      } else resolve(check ? output : { output, code })
    })
  })
}
