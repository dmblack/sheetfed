const CLEAN_UP = 2000

/**
 * Runs start() and returns its result, or stops waiting when signal is aborted. Work that can be stopped
 * gets a short time to clean up first. JavaScript that never pauses cannot be stopped this way.
 */
export async function untilStopped(signal, start, cleanUp = CLEAN_UP) {
  signal.throwIfAborted()
  let abort
  const stopped = new Promise((_, reject) => {
    abort = () => reject(signal.reason)
    signal.addEventListener('abort', abort)
  })
  const work = (async () => start())()
  try {
    return await Promise.race([work, stopped])
  } catch (error) {
    if (!signal.aborted) throw error
    let timer
    await Promise.race([work.catch(() => {}), new Promise((resolve) => { timer = setTimeout(resolve, cleanUp) })])
    clearTimeout(timer)
    throw signal.reason
  } finally {
    signal.removeEventListener('abort', abort)
  }
}
