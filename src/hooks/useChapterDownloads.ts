import { useEffect, useMemo, useRef } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { restQueryKeys, useDownloadsQuery, type DownloadState } from 'services'

const ON_THE_WAY = new Set<DownloadState>(['queued', 'starting', 'downloading', 'waitingForWifi'])

/**
 * A comic's chapters being kept for offline reading, by chapter and variant id. Chapters given as
 * pages leave the downloads once they're in the library, so the comic is read again then.
 */
export const useChapterDownloads = (comicId: string | null | undefined) => {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const { data } = useDownloadsQuery()
  const seenRef = useRef<{ comicId: typeof comicId; states: Map<string, DownloadState> } | null>(null)

  const downloads = useMemo(
    () => (data ?? []).filter((download) => download.keep && Boolean(comicId) && download.comicId === comicId),
    [comicId, data]
  )

  useEffect(() => {
    if (!data || !comicId) return
    const states = new Map(downloads.map((download) => [download.id, download.state]))
    const before = seenRef.current?.comicId === comicId ? seenRef.current.states : null
    seenRef.current = { comicId, states }
    if (!before) return

    if ([...before.keys()].some((id) => !states.has(id))) {
      void queryClient.invalidateQueries({ queryKey: restQueryKeys.library })
      void queryClient.invalidateQueries({ queryKey: restQueryKeys.libraryComic(comicId) })
    }
    downloads.forEach((download) => {
      if (download.state !== 'failed' || before.get(download.id) === 'failed') return
      toast.error(t('mainContent.chapterTable.bulk.makeOfflineErrorTitle'), {
        id: `download-${download.id}`,
        description: [download.title, download.error].filter(Boolean).join(': ')
      })
    })
  }, [comicId, data, downloads, queryClient, t])

  return useMemo(() => {
    const downloading = new Set<string>()
    const kept = new Set<string>()
    downloads.forEach((download) => {
      const target = ON_THE_WAY.has(download.state) ? downloading : download.state === 'complete' ? kept : null
      const id = download.variantId ?? download.chapterId
      if (target && id) target.add(id)
    })
    return { downloading, kept }
  }, [downloads])
}
