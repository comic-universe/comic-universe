import { useEffect, useState } from 'react'
import { useAccountSyncStore, usePluginSyncStore } from 'stores'

/** A sync shorter than this still shows for this long, instead of a flicker. */
const MIN_VISIBLE_MS = 800

/** Whether anything is syncing with the account now: plugins, the library or reading progress. */
export function useSyncActivity(): boolean {
  const pluginsSyncing = usePluginSyncStore((state) => state.status === 'syncing')
  const accountSyncing = useAccountSyncStore((state) => state.syncing)
  const syncing = pluginsSyncing || accountSyncing
  const [visible, setVisible] = useState(syncing)
  const [shownAt, setShownAt] = useState(0)

  useEffect(() => {
    if (syncing) {
      if (!visible) {
        setVisible(true)
        setShownAt(Date.now())
      }
      return
    }
    if (!visible) return
    const timer = window.setTimeout(
      () => setVisible(false),
      Math.max(0, shownAt + MIN_VISIBLE_MS - Date.now())
    )
    return () => window.clearTimeout(timer)
  }, [syncing, visible, shownAt])

  return visible
}
