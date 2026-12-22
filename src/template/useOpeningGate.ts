import { useEffect } from 'react'
import { useAccountSyncStore, useAppStore, useSettingsStore } from 'stores'

/** The first sync must start within this: the website may never answer the session check. */
const START_WITHIN_MS = 10_000

/**
 * Whether to hold the library back for the first sync since the app opened (or signed in).
 * Never for good: a sync that fails ends the wait too, one that can't start is given up on, there
 * is no wait offline, and the user can go in without it (setSkippedFor).
 */
export function useOpeningGate(): boolean {
  const userId = useAppStore((state) => state.account?.websiteUserId ?? null)
  const syncOnOpen = useSettingsStore((state) => state.syncOnOpen)
  const openedFor = useAccountSyncStore((state) => state.openedFor)
  const skippedFor = useAccountSyncStore((state) => state.skippedFor)
  const sessionChecked = useAccountSyncStore((state) => state.checkedToken !== null)
  const setSkippedFor = useAccountSyncStore((state) => state.setSkippedFor)
  const waiting = Boolean(
    userId && syncOnOpen && openedFor !== userId && skippedFor !== userId && navigator.onLine
  )

  useEffect(() => {
    if (!waiting || sessionChecked) return
    const timer = window.setTimeout(() => setSkippedFor(userId), START_WITHIN_MS)
    return () => window.clearTimeout(timer)
  }, [waiting, sessionChecked, userId, setSkippedFor])

  return waiting
}
