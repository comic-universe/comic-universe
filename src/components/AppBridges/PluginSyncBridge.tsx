import { FC, useEffect, useRef } from 'react'
import { useAccountSync } from 'hooks'
import { flushProgress } from 'services/librarySync'
import { useAccountSyncStore, useAppStore, useSettingsStore } from 'stores'

/** Coming back to the app syncs again, but not more often than this. */
const FOCUS_GAP_MS = 30_000

/**
 * Keeps this device's plugins, then its library and reading progress, matching the account's:
 * after signing in, when the app opens (Settings: syncOnOpen; Home waits for it), every few
 * minutes (syncEveryMinutes, 0 for only when asked) and when the app comes back to the front.
 * Readings waiting here are sent when the app goes to the back. Plugin failures show in the
 * Plugins tab; the rest try again at the next run.
 */
export const PluginSyncBridge: FC = () => {
  const runSync = useAccountSync()
  const hydrated = useAppStore((state) => state.accountHydrated)
  const savedToken = useAppStore((state) => state.account?.token ?? null)
  const checkedToken = useAccountSyncStore((state) => state.checkedToken)
  // Only a session the website has checked: a stale one is renewed or signed out first.
  const token = savedToken && savedToken === checkedToken ? savedToken : null
  const everyMinutes = useSettingsStore((state) => state.syncEveryMinutes)
  const userId = useAppStore((state) => state.account?.websiteUserId ?? null)
  const lastRun = useRef(0)
  /** The account whose first sync is running now. */
  const opening = useRef<string | null>(null)

  // Signed out: the next sign-in counts as opening again.
  useEffect(() => {
    if (!hydrated || userId) return
    const { setOpenedFor, setSkippedFor, setComicsBrought } = useAccountSyncStore.getState()
    setOpenedFor(null)
    setSkippedFor(null)
    setComicsBrought(0)
  }, [hydrated, userId])

  // The first sync of the session. A renewed token is the same session: it doesn't sync again.
  useEffect(() => {
    if (!hydrated || !token || !userId) return
    const { openedFor, setOpenedFor } = useAccountSyncStore.getState()
    if (openedFor === userId || opening.current === userId) return
    const justSignedIn = useAppStore.getState().accountAtOpen !== userId
    lastRun.current = Date.now()
    if (!justSignedIn && !useSettingsStore.getState().syncOnOpen) {
      setOpenedFor(userId)
      return
    }
    opening.current = userId
    void runSync({ complete: true })
      .catch(() => false)
      .then((ok) => {
        const account = useAppStore.getState().account
        // The session was renewed meanwhile, and the website refused the old token.
        const renewed = account?.websiteUserId === userId && account.token !== token
        return ok || !renewed ? ok : runSync({ complete: true })
      })
      .catch(() => false)
      .finally(() => {
        opening.current = null
        // Not if they signed out (or in as someone else) meanwhile.
        if (useAppStore.getState().account?.websiteUserId === userId) setOpenedFor(userId)
      })
  }, [hydrated, token, userId, runSync])

  useEffect(() => {
    if (!hydrated || !token) return

    const run = async () => {
      lastRun.current = Date.now()
      await runSync()
    }

    const onFront = () => {
      if (document.visibilityState === 'hidden') {
        void flushProgress().catch(() => undefined)
        return
      }
      if (Date.now() - lastRun.current > FOCUS_GAP_MS) void run()
    }

    if (everyMinutes === 0) {
      // Readings still go out when the app goes to the back.
      const onHidden = () => {
        if (document.visibilityState === 'hidden') void flushProgress().catch(() => undefined)
      }
      document.addEventListener('visibilitychange', onHidden)
      return () => document.removeEventListener('visibilitychange', onHidden)
    }
    const timer = window.setInterval(() => void run(), everyMinutes * 60_000)
    window.addEventListener('focus', onFront)
    document.addEventListener('visibilitychange', onFront)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('focus', onFront)
      document.removeEventListener('visibilitychange', onFront)
    }
  }, [hydrated, token, runSync, everyMinutes])

  return null
}
