import { spawn } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { validatePdfA } from './pdfa.js'

/**
 * Optional launcher for the tools that publish DocBook: Java, Saxon, Jing, the DocBook XSL stylesheets, the
 * DocBook schema and Apache FOP. Sheetfed never looks for them. Each path is given by the caller.
 *
 * java        Java command. Default: java, found on the PATH.
 * javaInitialHeapMb, javaMaxHeapMb  Optional non-negative safe integers in MiB, passed directly as -Xms and -Xmx
 *             to every Java invocation. Zero or omission leaves that option unset. Nonzero settings require
 *             Jing and FOP jar paths; executable wrappers control their own JVM arguments.
 * saxon       Saxon HE jar file.
 * jing        Jing jar file, or a command that runs Jing, such as Debian's /usr/bin/jing.
 * fop         FOP jar file, or a command that runs FOP, such as Debian's /usr/bin/fop. The jar must be the one with
 *             FOP's main class and a manifest that names its libraries, in the same folder as them, as Debian's
 *             /usr/share/java/fop.jar is.
 * docbookXsl  Folder of the DocBook XSL stylesheets for DocBook 5, with fo/docbook.xsl inside.
 * docbookRng  DocBook 5 RELAX NG schema.
 * veraPdf     Optional installed veraPDF Greenfield CLI application jar, required for PDF/A jobs.
 * fonts       The font files that FOP may use, besides the job's: a list of { family, path, weight, style }. weight
 *             is normal, bold or 100 to 900, and style is normal, italic or oblique; both are normal if not given.
 *             FOP is given these fonts and the job's, and no others: it does not look for fonts on the computer, so
 *             a document that uses a font in neither list is refused.
 *
 * Jar files are run with java, so they need no shell scripts and work the same on every platform.
 *
 * Returns the functions Sheetfed calls. Each runs one tool and returns its messages, or throws if it fails.
 * @param {object} [options] Caller-supplied tool paths, fonts and Java heap settings.
 * @param {number} [options.javaInitialHeapMb=0] Initial Java heap in MiB, or zero to leave it unset.
 * @param {number} [options.javaMaxHeapMb=0] Maximum Java heap in MiB, or zero to leave it unset.
 * @param {string} [options.veraPdf] Installed veraPDF Greenfield application jar for final PDF/A validation.
 * @returns {object} DocBook tool adapter with validation, transformation, rendering and version functions.
 * @throws {Error} If a required path or Java heap setting is invalid.
 */
export function fop({ java = 'java', javaInitialHeapMb = 0, javaMaxHeapMb = 0, saxon, jing, fop: command, docbookXsl, docbookRng, fonts = [], veraPdf } = {}) {
  for (const [name, value] of Object.entries({ saxon, jing, fop: command, docbookXsl, docbookRng })) {
    if (typeof value !== 'string' || !value) throw new Error(`The FOP tools need a path for ${name}.`)
  }
  if (!Array.isArray(fonts)) throw new Error('The FOP tools\' fonts must be a list.')
  if (veraPdf !== undefined && (typeof veraPdf !== 'string' || !isJar(veraPdf))) throw new Error('veraPdf must be the path to the veraPDF Greenfield application jar.')
  const heap = heapArguments(javaInitialHeapMb, javaMaxHeapMb)
  if (heap.length && (!isJar(jing) || !isJar(command))) {
    throw new Error('Java heap settings require jar paths for jing and fop. Executable wrappers control their own JVM arguments.')
  }
  const javaArguments = [...JAVA, ...heap]
  // A jar runs with java and FOP's own logging settings, which Debian's script also uses; a command runs itself.
  const tool = (path, settings = []) => isJar(path)
    ? (args, signal, options) => run(java, [...javaArguments, ...settings, '-jar', path, ...args], signal, { name: path, ...options })
    : (args, signal, options) => run(path, args, signal, options)
  const runFop = tool(command, FOP_LOGGING)
  const runJing = tool(jing)
  return {
    stylesheet: join(docbookXsl, 'fo', 'docbook.xsl'),
    fonts: fonts.map((font, index) => fontFile(font, `fonts[${index}]`)),
    ...(veraPdf ? {
      /**
       * Validates final PDF bytes with the caller-supplied independent veraPDF installation.
       * @param {Buffer} pdf Final published bytes.
       * @param {string} profile Requested PDF/A profile.
       * @param {AbortSignal} [signal] Cancels validation.
       * @returns {Promise<void>} Resolves after the selected profile confirms conformance.
       */
      validatePdfA: (pdf, profile, signal) => validatePdfA(pdf, profile, { java, javaArguments, jar: veraPdf, signal })
    } : {}),
    /**
     * Reads tool identities using the same Java heap settings as the publishing stages.
     * @param {AbortSignal} [signal] Cancels the version probes.
     * @returns {Promise<object>} Tool versions used in publication metadata.
     */
    async versions(signal) {
      const saxonVersion = (await run(java, [...javaArguments, '-cp', saxon, 'net.sf.saxon.Transform', '-t', '-?'], signal, { check: false, name: saxon })).output.match(/Saxon\S* \S+/)?.[0]
      const fopVersion = (await runFop(['-version'], signal)).match(/FOP Version \S+/)?.[0]
      const docbookVersion = (await readFile(join(docbookXsl, 'VERSION.xsl'), 'utf8')).match(/<fm:Version>([^<]+)</)?.[1]
      const javaVersion = (await run(java, [...javaArguments, '-version'], signal)).match(/version "([^"]+)"/)?.[1]
      if (!saxonVersion || !fopVersion || !docbookVersion || !javaVersion) throw new Error('Cannot find the version of Saxon, FOP, DocBook XSL or Java.')
      return { fop: fopVersion.replace('FOP Version', 'Apache FOP'), saxon: saxonVersion, docbookXsl: docbookVersion, java: javaVersion }
    },
    /**
     * Returns Jing's input problems, while memory exhaustion rejects as a runtime failure.
     * @param {string} file Staged DocBook document.
     * @param {AbortSignal} [signal] Cancels validation.
     * @returns {Promise<string[]>} Nonempty validation diagnostics, or an empty list for valid input.
     */
    async validate(file, signal) {
      const { output, code } = await runJing([docbookRng, file], signal, { check: false })
      const problems = output.split('\n').filter((line) => line.trim())
      if (code !== 0 && !problems.length) throw new Error(`${jing} failed with exit code ${code} and gave no reason.`)
      return problems
    },
    /** Transforms the staged document with Saxon and the caller's Java heap settings. */
    transform: (stylesheet, input, output, signal) => run(java, [...javaArguments, '-cp', saxon, 'net.sf.saxon.Transform', `-s:${input}`, `-xsl:${stylesheet}`, `-o:${output}`], signal, { name: saxon }),
    /** Lays out XSL-FO using FOP's intermediate PDF representation. */
    layout: (input, config, output, signal) => runFop(['-c', config, '-fo', input, '-if', 'application/pdf', output], signal),
    /** Renders FOP's intermediate pages to the requested PDF file. */
    render: (input, config, output, signal) => runFop(['-c', config, '-ifin', input, '-pdf', output], signal)
  }
}

/**
 * Reads a tools file: JSON with the settings that fop() takes. A path in it that starts with ./ or ../ is relative
 * to the file's folder, so that a folder of tools can be moved. Other paths, and commands found on the PATH, such as
 * java, are used as they are. settings replace the file's settings, such as { java } for another Java.
 * @param {string} file Tools JSON file, with optional Java heap values in MiB.
 * @param {object} [settings] Caller overrides; zero clears an initial or maximum heap value from the file.
 * @returns {Promise<object>} Validated DocBook tool adapter.
 */
export async function readToolsFile(file, settings = {}) {
  const tools = JSON.parse(await readFile(file, 'utf8'))
  if (tools === null || typeof tools !== 'object' || Array.isArray(tools)) throw new Error('The FOP tools must be an object.')
  const base = dirname(resolve(file))
  const local = (path) => (typeof path === 'string' && /^\.\.?\//.test(path) ? join(base, path) : path)
  const paths = Object.fromEntries(Object.entries(tools).map(([key, value]) => [key, key === 'fonts' ? value : local(value)]))
  if (Array.isArray(tools.fonts)) {
    paths.fonts = tools.fonts.map((font) => (font !== null && typeof font === 'object' && !Array.isArray(font) ? { ...font, path: local(font.path) } : font))
  }
  return fop({ ...paths, ...settings })
}

// Settings for every Java tool, so that each gives the same messages and bytes on every computer: Java on
// Windows takes its time zone from Windows, not TZ, and writes in the console's code page.
const JAVA = ['-Djava.awt.headless=true', '-Duser.timezone=UTC', '-Duser.language=en', '-Duser.country=', '-Dfile.encoding=UTF-8', '-Dstdout.encoding=UTF-8', '-Dstderr.encoding=UTF-8']
const FOP_LOGGING = ['-Dorg.apache.commons.logging.Log=org.apache.commons.logging.impl.SimpleLog', '-Dorg.apache.commons.logging.simplelog.defaultlog=INFO']
const isJar = (path) => /\.jar$/i.test(path)

/**
 * Validates caller-owned Java heap controls and produces arguments without evaluating shell text.
 * @param {number} initial Initial heap in MiB, or zero to leave the JVM option unset.
 * @param {number} maximum Maximum heap in MiB, or zero to leave the JVM option unset.
 * @returns {string[]} Heap arguments placed before the Java entry point.
 * @throws {Error} If either value is invalid or an explicit initial heap exceeds an explicit maximum.
 */
function heapArguments(initial, maximum) {
  for (const [name, value] of Object.entries({ javaInitialHeapMb: initial, javaMaxHeapMb: maximum })) {
    if (!Number.isSafeInteger(value) || value < 0) throw new Error(`${name} must be a non-negative safe integer in MiB (0 leaves it unset).`)
  }
  if (initial && maximum && initial > maximum) throw new Error('javaInitialHeapMb must not exceed javaMaxHeapMb when both are set.')
  return [...(initial ? [`-Xms${initial}m`] : []), ...(maximum ? [`-Xmx${maximum}m`] : [])]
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

/**
 * Runs a tool and collects its output, preserving Java memory failures before shortening ordinary diagnostics.
 * @param {string} command Executable supplied by the caller.
 * @param {string[]} args Arguments passed directly to the executable.
 * @param {AbortSignal} [signal] Stops the child process when publishing is cancelled.
 * @param {object} [options] Diagnostic settings for the selected tool.
 * @param {boolean} [options.check=true] Reject ordinary nonzero exits instead of returning their output and status.
 * @param {string} [options.name=command] Tool identity included in failure messages.
 * @returns {Promise<string|object>} Output, or output and exit status when ordinary exit checking is disabled.
 */
function run(command, args, signal, { check = true, name = command } = {}) {
  return new Promise((resolve, reject) => {
    // The same language and time zone everywhere, so that messages can be read and the same job gives the same bytes.
    const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'], signal, env: { ...process.env, LC_ALL: 'C.UTF-8', TZ: 'UTC' } })
    const out = []
    const err = []
    child.stdout.on('data', (chunk) => out.push(chunk))
    child.stderr.on('data', (chunk) => err.push(chunk))
    child.on('error', (error) => reject(error.name === 'AbortError' ? signal.reason : new Error(`Cannot run ${command}: ${error.message}`)))
    child.on('close', (code, stoppedBy) => {
      // Windows tools end lines with CR LF.
      const output = Buffer.concat([...out, ...err]).toString('utf8').replace(/\r\n/g, '\n')
      const lines = output.trim().split('\n')
      const memory = lines.filter((line) => JAVA_MEMORY_FAILURE.test(line) && !JAVA_OPTIONS_NOTICE.test(line))
      /** Java memory exhaustion is a runtime failure even for tools whose nonzero exits can mean invalid input. */
      if (code !== 0 && memory.length) {
        const details = [...new Set([...memory.slice(0, 5), ...lines.slice(-20)])].join('\n')
        reject(Object.assign(new Error(`${name} ran out of memory. Check javaInitialHeapMb/javaMaxHeapMb and the memory available to the process.\n${details}`), {
          code: 'ERR_JAVA_OUT_OF_MEMORY', output, exitCode: code, signal: stoppedBy
        }))
        return
      }
      /** A killed validator cannot report whether a document is valid, regardless of ordinary exit checking. */
      if (stoppedBy) {
        reject(Object.assign(new Error(`${name} was terminated by ${stoppedBy}.${output.trim() ? `\n${lines.slice(-20).join('\n')}` : ''}`), {
          output, exitCode: code, signal: stoppedBy
        }))
        return
      }
      if (check && code !== 0) {
        reject(Object.assign(new Error(`${name} failed:\n${lines.slice(-20).join('\n')}`), { output, exitCode: code, signal: stoppedBy }))
      } else resolve(check ? output : { output, code })
    })
  })
}

/** Actual Java exception or allocation-failure signatures, including startup failures that cannot create a heap. */
const JAVA_MEMORY_FAILURE = /(?:^|[\s:])(?:java\.lang\.)?OutOfMemoryError(?::|\s*$)|There is insufficient memory for the Java Runtime Environment to continue|Native memory allocation .* failed|Could not reserve enough space for .*heap/i

/** JVM option notices describe configuration rather than a failed allocation, even when an option names OOM. */
const JAVA_OPTIONS_NOTICE = /^(?:NOTE: )?Picked up (?:JAVA_TOOL_OPTIONS|JDK_JAVA_OPTIONS|_JAVA_OPTIONS):/
