import { useCallback } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useAppStore, useNewChaptersStore } from 'stores'
import { LIBRARY_ROUTE } from 'utils'

/** Where a step came from, so going back to it doesn't stack another one on the history. */
interface CameFrom {
  from?: 'library' | 'comic'
}

/**
 * Moving between the library's catalog and a comic. Both are steps in the history, so Android's
 * back gesture goes from the comic to the catalog it was opened from.
 */
export function useLibraryNavigation() {
  const navigate = useNavigate()
  const location = useLocation()
  const setSelectedWorkId = useAppStore((state) => state.setSelectedWorkId)
  const clearNewChapters = useNewChaptersStore((state) => state.clear)
  const isLibraryOpen = location.pathname === '/' && new URLSearchParams(location.search).has('library')
  const from = (location.state as CameFrom | null)?.from

  const openLibrary = useCallback(() => {
    if (isLibraryOpen) return
    if (from === 'library') navigate(-1)
    else navigate(LIBRARY_ROUTE, { state: { from: 'comic' } satisfies CameFrom })
  }, [from, isLibraryOpen, navigate])

  /** Back to the comic that was open. */
  const closeLibrary = useCallback(() => {
    if (!isLibraryOpen) return
    const { selectedWorkId } = useAppStore.getState()
    if (selectedWorkId) void clearNewChapters(selectedWorkId)
    if (from === 'comic') navigate(-1)
    else navigate('/', { state: { from: 'library' } satisfies CameFrom })
  }, [clearNewChapters, from, isLibraryOpen, navigate])

  /** Shows a comic (null: none), its new chapters seen. */
  const openComic = useCallback(
    (comicId: string | null) => {
      if (comicId) void clearNewChapters(comicId)
      setSelectedWorkId(comicId)
      if (isLibraryOpen) navigate('/', { state: { from: 'library' } satisfies CameFrom })
    },
    [clearNewChapters, isLibraryOpen, navigate, setSelectedWorkId]
  )

  return { isLibraryOpen, openLibrary, closeLibrary, openComic }
}
