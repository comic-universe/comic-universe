import { useCallback } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { getAccountStatus, restQueryKeys, type AccountStatus } from 'services'
import { flushProgress, syncAccount } from 'services/librarySync'
import { afterComicsRemoved, followMovedPlugins, syncPlugins } from 'services/pluginSync'
import { useAccountSyncStore, useAppStore } from 'stores'

/** Far more than a full library needs (a few comics a round); only stops a sync that never ends. */
const MAX_ROUNDS = 1000

/** What changed on the account, or null when it can't be asked: each step then finds out itself. */
async function readStatus(): Promise<AccountStatus | null> {
  const token = useAppStore.getState().account?.token
  if (!token) return null
  // Before asking, so this device's own readings don't look like news at the next sync.
  await flushProgress().catch(() => 0)
  const status = await getAccountStatus(token).catch(() => null)
  if (status) useAccountSyncStore.getState().setMinimumAppVersion(status.minimumAppVersion)
  return status
}

/**
 * Runs a full sync with the account: plugins first (comics need them), then the library,
 * reading progress and preferences, and shows what changed. Resolves to whether every part
 * reached the account. `force` goes through everything even if the account looks unchanged.
 * What waits here goes first; then one small request says whether the account changed, and only
 * the parts that did are downloaded: with nothing new, that request is all a sync costs.
 * One sync brings a few comics; `complete` goes on until none are left that can be added.
 */
export function useAccountSync() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()

  return useCallback(
    async ({
      force = false,
      complete = false
    }: { force?: boolean; complete?: boolean } = {}): Promise<boolean> => {
      let ok = true
      const status = await readStatus()
      try {
        const result = await syncPlugins({ force, status })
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
        const added: string[] = []
        const removed: string[] = []
        const progressComics = new Set<string>()
        const preferenceScopes = new Set<string>()
        for (let round = 0; round < (complete ? MAX_ROUNDS : 1); round += 1) {
          const result = await syncAccount({
            force: force && round === 0,
            status: round === 0 ? status : null
          })
          if (!result) return false
          const library = result.library
          result.progressComics.forEach((id) => progressComics.add(id))
          result.preferenceScopes.forEach((scope) => preferenceScopes.add(scope))
          if (library && (library.added.length || library.removed.length)) {
            added.push(...library.added)
            removed.push(...library.removed)
            if (complete) useAccountSyncStore.getState().setComicsBrought(added.length)
            await afterComicsRemoved(queryClient, library.removedIds)
            await queryClient.invalidateQueries({ queryKey: restQueryKeys.library })
          }
          // A round that adds nothing leaves only comics that can't be added now.
          const moreComics = Boolean(library?.added.length && library.waiting > 0)
          if (!moreComics && result.caughtUp) break
        }
        if (added.length || removed.length) {
          toast.success(t('library.sync.updated'), {
            description: [
              added.length ? t('library.sync.added', { names: added.join(', ') }) : null,
              removed.length ? t('library.sync.removed', { names: removed.join(', ') }) : null
            ]
              .filter(Boolean)
              .join(' ')
          })
        }
        if (progressComics.size) {
          await queryClient.invalidateQueries({ queryKey: ['rest', 'db', 'find', 'read_progress'] })
        }
        if (preferenceScopes.size) {
          await queryClient.invalidateQueries({ queryKey: ['rest', 'db', 'find', 'app_state'] })
        }
      } catch (error) {
        console.warn('[account-sync]', error)
        ok = false
      }
      // Not waited for: a plugin that doesn't answer would hold the sync.
      if (ok) {
        void followMovedPlugins()
          .then(async (names) => {
            if (names.length === 0) return
            await queryClient.invalidateQueries({ queryKey: ['rest', 'db', 'list', 'plugins'] })
            toast.success(t('plugins.sync.moved', { names: names.join(', ') }))
          })
          .catch(() => undefined)
      }
      if (ok) useAccountSyncStore.getState().setLastSyncedAt(new Date().toISOString())
      return ok
    },
    [queryClient, t]
  )
}
