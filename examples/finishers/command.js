import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'

/**
 * Runs any external PDF tool. It must exit non-zero on failure.
 * command(input, output, job) returns [executable, ...arguments]. No shell is used.
 * @param {object} options Caller-supplied command configuration.
 * @param {string} options.name Name used in publishing diagnostics.
 * @param {string[]} [options.handles] Requested features supplied by this converter.
 * @param {function(string, string, object): string[]} options.command Builds the executable and its arguments.
 * @returns {object} A finisher that returns the tool's output PDF.
 */
export function external({ name, handles, command }) {
  return commandFinisher({ name, handles, command, changesPdf: true })
}

/**
 * Checks the final PDF with a caller-supplied command, returning the original bytes unchanged.
 * Put this finisher last. Its command must leave the input unchanged and exit non-zero when any requested check fails; tools
 * that report failure only in their output need an adapter that translates that result to an exit code.
 * @param {object} options Caller-supplied validator configuration.
 * @param {string} options.name Name of the final validation step.
 * @param {function(string, object): string[]} options.command Builds [executable, ...arguments] from input and job.
 * @returns {object} A finisher that refuses on validation failure and preserves successful input bytes.
 */
export function validation({ name, command }) {
  return commandFinisher({
    name,
    handles: [],
    /** Adapts the validator's input-only command to the common command runner. */
    command(input, output, job) { return command(input, job) },
    changesPdf: false
  })
}

/**
 * Shares isolated temporary-file handling and stop behaviour between conversion and validation.
 * @param {object} options Command configuration and result behaviour.
 * @param {string} options.name Finisher name.
 * @param {string[]} [options.handles] Features handled by a converter.
 * @param {function(string, string, object): string[]} options.command Builds executable arguments without a shell.
 * @param {boolean} options.changesPdf Whether to read a newly produced output file.
 * @returns {object} A publishing finisher with an asynchronous run method.
 */
function commandFinisher({ name, handles, command, changesPdf }) {
  return {
    name,
    handles,
    /**
     * Runs the tool on a private copy and removes temporary files on success, refusal or cancellation.
     * @param {Uint8Array} pdf PDF bytes from the preceding publishing step.
     * @param {object} job Copy of the publishing job.
     * @param {function} read Publisher file reader, unused by command tools.
     * @param {AbortSignal} signal Whole-job cancellation signal.
     * @returns {Promise<Uint8Array>} Converted bytes, or the identical validation input.
     */
    async run(pdf, job, read, signal) {
      const folder = await mkdtemp(join(tmpdir(), 'finisher-'))
      try {
        const [input, output] = [join(folder, 'in.pdf'), join(folder, 'out.pdf')]
        await writeFile(input, pdf, { signal })
        const [executable, ...args] = command(input, output, job)
        await promisify(execFile)(executable, args, { signal, killSignal: 'SIGKILL' })
        if (changesPdf) return await readFile(output)
        /** Refuse a repairing validator: its modified copy is not the artifact that would be published. */
        if (Buffer.compare(await readFile(input), pdf) !== 0) {
          throw new Error(`Validator "${name}" changed its input PDF. Run changes as a converting finisher before validation.`)
        }
        return pdf
      } finally {
        await rm(folder, { recursive: true, force: true })
      }
    }
  }
}
