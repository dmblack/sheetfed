import { spawn } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const ARGS = [
  '--headless',
  '--remote-debugging-pipe',
  '--no-first-run',
  '--disable-background-networking',
  // Otherwise page loads can wait for a locked keyring whose unlock prompt has no display to appear on.
  // Safe here: the temporary profile never holds saved passwords or sign-ins.
  '--password-store=basic',
  // Supplied files are served by request interception. Anything that bypasses it reaches a dead proxy.
  '--proxy-server=127.0.0.1:9',
  '--proxy-bypass-list=<-loopback>',
  // WebRTC does not use the proxy. The full browser and headless shell each use a different one of these.
  '--webrtc-ip-handling-policy=disable_non_proxied_udp',
  '--force-webrtc-ip-handling-policy=disable_non_proxied_udp'
]

/** Optional launcher: returns a function that starts Chromium and connects over a private pipe, not a port. */
export const chromium = (executable) => async () => {
  const profile = await mkdtemp(join(tmpdir(), 'sheetfed-'))
  const child = spawn(executable, [...ARGS, `--user-data-dir=${profile}`], {
    stdio: ['ignore', 'ignore', 'pipe', 'pipe', 'pipe']
  })
  const [, , stderr, input, output] = child.stdio
  const pending = new Map()
  const listeners = new Map()
  let lastId = 0
  let failure
  let log = ''
  let partial = []

  const fail = (error) => {
    failure ??= error
    for (const { reject } of pending.values()) reject(failure)
    pending.clear()
  }
  const exited = new Promise((resolve) => {
    child.once('error', (error) => resolve(fail(new Error(`Cannot start browser: ${error.message}`))))
    child.once('close', (code) => resolve(fail(new Error(`Browser exited (${code}). ${log}`.trim()))))
  })

  stderr.setEncoding('utf8').on('data', (text) => (log = (log + text).slice(-2000)))
  input.on('error', () => {}) // The exit handler reports why the pipe closed.
  output.setEncoding('utf8').on('data', (text) => {
    const messages = text.split('\0')
    partial.push(messages.shift())
    for (const next of messages) {
      receive(JSON.parse(partial.join('')))
      partial = [next]
    }
  })

  function receive({ id, method, params, result, error }) {
    if (method) return listeners.get(method)?.(params)
    const call = pending.get(id)
    pending.delete(id)
    if (error) call?.reject(new Error(error.message))
    else call?.resolve(result)
  }

  function send(method, params = {}, sessionId) {
    if (failure) return Promise.reject(failure)
    return new Promise((resolve, reject) => {
      pending.set(++lastId, { resolve, reject })
      input.write(JSON.stringify({ id: lastId, method, params, sessionId }) + '\0')
    })
  }

  async function close() {
    const kill = setTimeout(() => child.kill('SIGKILL'), 5000)
    await send('Browser.close').catch(() => {})
    await exited
    clearTimeout(kill)
    await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }

  return { send, close, on: (method, listener) => listeners.set(method, listener) }
}
