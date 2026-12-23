/**
 * When to try again what failed, usually because the device was offline. Whoever has something
 * that failed listens here, and is asked to retry:
 * - `signal`: the connection came back, or the app came back to the front;
 * - `timer`: every few seconds, then every minute, while the app is in view. Not every system
 *   says when the connection returns, or says it before the network really works.
 */
export type RecoveryCause = 'signal' | 'timer'
type Listener = (cause: RecoveryCause) => void

const DELAYS_MS = [3_000, 6_000, 12_000, 30_000, 60_000]
/** Coming back to the front fires several events at once. */
const SIGNAL_GAP_MS = 1_000

const listeners = new Set<Listener>()
let step = 0
let timer: number | undefined
let lastSignal = 0
let emptySince = 0

const notify = (cause: RecoveryCause) => {
  for (const listener of [...listeners]) listener(cause)
}

const schedule = () => {
  window.clearTimeout(timer)
  timer = undefined
  if (listeners.size === 0 || document.visibilityState === 'hidden') return
  timer = window.setTimeout(() => {
    step = Math.min(step + 1, DELAYS_MS.length - 1)
    notify('timer')
    schedule()
  }, DELAYS_MS[step])
}

const onSignal = () => {
  if (document.visibilityState === 'hidden') {
    schedule()
    return
  }
  const now = Date.now()
  if (now - lastSignal < SIGNAL_GAP_MS) {
    // Hidden and back at once: the timer had stopped.
    if (timer === undefined) schedule()
    return
  }
  lastSignal = now
  step = 0
  notify('signal')
  schedule()
}

window.addEventListener('online', () => {
  lastSignal = 0
  onSignal()
})
window.addEventListener('focus', onSignal)
document.addEventListener('visibilitychange', onSignal)

/** Calls `listener` whenever it's worth trying again, until the returned function is called. */
export const onRecoveryCheck = (listener: Listener): (() => void) => {
  if (listeners.size === 0) {
    // A retry that fails leaves and comes back: it must not start over at the short waits.
    if (Date.now() - emptySince > DELAYS_MS[DELAYS_MS.length - 1]) step = 0
  }
  listeners.add(listener)
  if (timer === undefined) schedule()
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0) {
      emptySince = Date.now()
      schedule()
    }
  }
}
