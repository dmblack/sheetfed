import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'

/**
 * Runs any external PDF tool, such as a PDF/A converter. It must exit non-zero on failure.
 * command(input, output, job) returns [executable, ...arguments]. No shell is used.
 */
export const external = ({ name, handles, command }) => ({
  name,
  handles,
  async run(pdf, job, read, signal) {
    const folder = await mkdtemp(join(tmpdir(), 'finisher-'))
    try {
      const [input, output] = [join(folder, 'in.pdf'), join(folder, 'out.pdf')]
      await writeFile(input, pdf)
      const [executable, ...args] = command(input, output, job)
      await promisify(execFile)(executable, args, { signal })
      return await readFile(output)
    } finally {
      await rm(folder, { recursive: true, force: true })
    }
  }
})
