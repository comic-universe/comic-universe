import { useEffect, useRef } from 'react'
import { dbList, type LibraryListItem, useLibraryListQuery } from 'services'
import { useAppStore, useSettingsStore } from 'stores'

/** The comic read most recently, or the first one when none was read. */
async function lastReadComic(library: LibraryListItem[]): Promise<string> {
  const inLibrary = new Set(library.map((comic) => comic.comicId))
  const records = await dbList<{ comicId?: string }>('read_progress', 5000).catch(() => [])
  let latest: { comicId: string; updatedAt: string } | null = null
  for (const record of records) {
    const comicId = record.data?.comicId
    if (!comicId || !inLibrary.has(comicId)) continue
    if (!latest || record.updated_at > latest.updatedAt) {
      latest = { comicId, updatedAt: record.updated_at }
    }
  }
  return latest?.comicId ?? library[0].comicId
}

/**
 * Chooses a comic when a comic's page shows with none chosen: when the app opens, and on leaving
 * the catalog without picking one. Once each time, so removing the open comic doesn't jump to another.
 */
export function useOpeningComic(libraryOpen: boolean) {
  const library = useLibraryListQuery().data
  const selectedWorkId = useAppStore((state) => state.selectedWorkId)
  const chosenRef = useRef(false)

  useEffect(() => {
    if (libraryOpen) {
      chosenRef.current = false
      return
    }
    if (selectedWorkId) chosenRef.current = true
    if (chosenRef.current || !library?.length) return
    chosenRef.current = true

    const first = useSettingsStore.getState().openTo === 'first'
    void (first ? Promise.resolve(library[0].comicId) : lastReadComic(library)).then((comicId) => {
      // The user may have picked a comic while this was loading.
      const { selectedWorkId: picked, setSelectedWorkId } = useAppStore.getState()
      if (!picked) setSelectedWorkId(comicId)
    })
  }, [library, libraryOpen, selectedWorkId])
}
