import { FC, useEffect } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { afterComicsRemoved, syncPlugins } from 'services/pluginSync'
import { useAppStore } from 'stores'

const EVERY_MS = 5 * 60_000
/** Coming back to the app syncs again, but not more often than this. */
const FOCUS_GAP_MS = 30_000

/**
 * Keeps this device's plugins matching the account's: when signing in, every few minutes and
 * when the app comes back to the front. Failures only show in the Plugins window.
 */
export const PluginSyncBridge: FC = () => {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const hydrated = useAppStore((state) => state.accountHydrated)
  const token = useAppStore((state) => state.account?.token ?? null)

  useEffect(() => {
    if (!hydrated || !token) return
    let lastRun = 0

    const run = async () => {
      lastRun = Date.now()
      try {
        const result = await syncPlugins()
        if (!result) return
        if (result.added.length || result.removed.length || result.changed) {
          await queryClient.invalidateQueries({ queryKey: ['rest', 'db', 'list', 'plugins'] })
        }
        await afterComicsRemoved(queryClient, result.comicsRemoved)
        if (result.added.length || result.removed.length) {
          toast.success(t('plugins.sync.updated'), {
            description: [
              result.added.length ? t('plugins.sync.added', { names: result.added.join(', ') }) : null,
              result.removed.length ? t('plugins.sync.removed', { names: result.removed.join(', ') }) : null,
              result.comicsRemoved.length
                ? t('plugins.sync.comicsRemoved', { count: result.comicsRemoved.length })
                : null
            ]
              .filter(Boolean)
              .join(' ')
          })
        }
      } catch {
        // Shown in the Plugins window (usePluginSyncStore); the next run tries again.
      }
    }

    const onFront = () => {
      if (document.visibilityState === 'visible' && Date.now() - lastRun > FOCUS_GAP_MS) void run()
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
  }, [hydrated, token, queryClient, t])

  return null
}
