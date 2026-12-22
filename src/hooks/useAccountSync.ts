import { useCallback } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { restQueryKeys } from 'services'
import { syncAccount } from 'services/librarySync'
import { afterComicsRemoved, syncPlugins } from 'services/pluginSync'

/**
 * Runs a full sync with the account: plugins first (comics need them), then the library,
 * reading progress and preferences, and shows what changed. Resolves to whether every part
 * reached the account. `force` goes through everything even if the account looks unchanged.
 */
export function useAccountSync() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()

  return useCallback(
    async ({ force = false }: { force?: boolean } = {}): Promise<boolean> => {
      let ok = true
      try {
        const result = await syncPlugins()
        if (!result) return false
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
        ok = false
      }
      try {
        const result = await syncAccount({ force })
        if (!result) return false
        const library = result.library
        if (library && (library.added.length || library.removed.length)) {
          await afterComicsRemoved(queryClient, library.removedIds)
          await queryClient.invalidateQueries({ queryKey: restQueryKeys.library })
          toast.success(t('library.sync.updated'), {
            description: [
              library.added.length ? t('library.sync.added', { names: library.added.join(', ') }) : null,
              library.removed.length
                ? t('library.sync.removed', { names: library.removed.join(', ') })
                : null
            ]
              .filter(Boolean)
              .join(' ')
          })
        }
        if (result.progressComics.length) {
          await queryClient.invalidateQueries({ queryKey: ['rest', 'db', 'find', 'read_progress'] })
        }
        if (result.preferenceScopes.length) {
          await queryClient.invalidateQueries({ queryKey: ['rest', 'db', 'find', 'app_state'] })
        }
      } catch (error) {
        console.warn('[account-sync]', error)
        ok = false
      }
      return ok
    },
    [queryClient, t]
  )
}
