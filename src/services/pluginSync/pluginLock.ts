let last: Promise<unknown> = Promise.resolve()

/** Runs changes to this device's plugins one at a time, so a sync and a move never mix. */
export function withPluginLock<T>(change: () => Promise<T>): Promise<T> {
  const run = last.then(change)
  last = run.catch(() => undefined)
  return run
}
