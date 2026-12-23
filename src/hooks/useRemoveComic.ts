import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { restQueryKeys, useDeleteLibraryComicMutation, useLibraryListQuery } from 'services'
import { removeComicFromAccount } from 'services/librarySync'
import { useNewChaptersStore } from 'stores'

/** Removing a comic from the library, after `RemoveComicSheet` confirms: the account goes first. */
export function useRemoveComic(onRemoved: (comicId: string) => void) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const libraryQuery = useLibraryListQuery()
  const clearNewChapters = useNewChaptersStore((state) => state.clear)
  const deleteLibraryComicMutation = useDeleteLibraryComicMutation()
  const [removingId, setRemovingId] = useState<string | null>(null)
  const [confirmId, setConfirmId] = useState<string | null>(null)
  const titleOf = (comicId: string) =>
    libraryQuery.data?.find((comic) => comic.comicId === comicId)?.title || comicId

  const confirm = async () => {
    if (removingId || !confirmId) return
    const comicId = confirmId
    const title = titleOf(comicId)
    setRemovingId(comicId)
    try {
      await removeComicFromAccount(comicId)
      await deleteLibraryComicMutation.mutateAsync(comicId)
      void clearNewChapters(comicId)
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: restQueryKeys.library }),
        queryClient.invalidateQueries({ queryKey: ['rest', 'library', 'comic'] }),
        queryClient.invalidateQueries({ queryKey: ['rest', 'library', 'chapters'] }),
        queryClient.invalidateQueries({ queryKey: ['rest', 'db', 'find', 'read_progress'] })
      ])
      await libraryQuery.refetch()
      onRemoved(comicId)
    } catch (error) {
      console.warn('[library] remove failed:', error)
      toast.error(t('library.remove.failed', { title }))
      await queryClient.invalidateQueries({ queryKey: restQueryKeys.library })
    } finally {
      setRemovingId(null)
      setConfirmId(null)
    }
  }

  return {
    removingId,
    askToRemove: setConfirmId,
    /** For `RemoveComicSheet`. */
    sheet: {
      title: confirmId ? titleOf(confirmId) : null,
      removing: Boolean(removingId),
      onCancel: () => setConfirmId(null),
      onConfirm: () => void confirm()
    }
  }
}
