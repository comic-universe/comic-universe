import type { QueryClient } from '@tanstack/react-query'
import { restQueryKeys } from 'services'
import { useAppStore, useNewChaptersStore } from 'stores'
import { isLibraryRoute } from 'utils'
import { checkLibraryForNewChapters } from './checkLibrary'

/**
 * Checks the library for new chapters unless a check is running, and marks the comics that got
 * some (the one open on screen is refreshed instead). Without `force` it only runs when the last
 * check is older than `everyHours`; 0 hours means only when forced. Resolves to whether it ran.
 */
export async function runNewChaptersCheck(
  queryClient: QueryClient,
  { everyHours, force = false, shouldStop = () => false }: {
    everyHours: number
    force?: boolean
    shouldStop?: () => boolean
  }
): Promise<boolean> {
  const store = useNewChaptersStore.getState
  await store().hydrate()
  if (store().checking) return false
  if (!force) {
    // Offline every comic would fail, and still count as checked.
    if (everyHours === 0 || !navigator.onLine) return false
    const { checkedAt } = store()
    if (checkedAt && Date.now() - Date.parse(checkedAt) < everyHours * 60 * 60_000) return false
  }

  store().setChecking(true)
  try {
    await checkLibraryForNewChapters(async (comicId, added) => {
      await queryClient.invalidateQueries({ queryKey: restQueryKeys.libraryComic(comicId) })
      const onScreen = useAppStore.getState().selectedWorkId === comicId && !isLibraryRoute()
      if (!onScreen) await store().add(comicId, added)
    }, shouldStop)
    await queryClient.invalidateQueries({ queryKey: restQueryKeys.library })
    if (!shouldStop()) await store().setCheckedAt(new Date().toISOString())
    return true
  } finally {
    store().setChecking(false)
  }
}
