import { FC, useEffect } from 'react'
import { useAccountSync } from 'hooks'
import { flushProgress } from 'services/librarySync'
import { useAccountSyncStore, useAppStore } from 'stores'

const EVERY_MS = 5 * 60_000
/** Coming back to the app syncs again, but not more often than this. */
const FOCUS_GAP_MS = 30_000

/**
 * Keeps this device's plugins, then its library and reading progress, matching the account's:
 * when signing in, every few minutes and when the app comes back to the front. Readings waiting
 * here are sent when the app goes to the back. Plugin failures show in the Plugins window; the
 * rest try again at the next run.
 */
export const PluginSyncBridge: FC = () => {
  const runSync = useAccountSync()
  const hydrated = useAppStore((state) => state.accountHydrated)
  const savedToken = useAppStore((state) => state.account?.token ?? null)
  const checkedToken = useAccountSyncStore((state) => state.checkedToken)
  // Only a session the website has checked: a stale one is renewed or signed out first.
  const token = savedToken && savedToken === checkedToken ? savedToken : null

  useEffect(() => {
    if (!hydrated || !token) return
    let lastRun = 0

    const run = async () => {
      lastRun = Date.now()
      await runSync()
    }

    const onFront = () => {
      if (document.visibilityState === 'hidden') {
        void flushProgress().catch(() => undefined)
        return
      }
      if (Date.now() - lastRun > FOCUS_GAP_MS) void run()
    }

    void run()
    const timer = window.setInterval(() => void run(), EVERY_MS)
    window.addEventListener('focus', onFront)
    document.addEventListener('visibilitychange', onFront)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('focus', onFront)
      document.removeEventListener('visibilitychange', onFront)
    }
  }, [hydrated, token, runSync])

  return null
}
