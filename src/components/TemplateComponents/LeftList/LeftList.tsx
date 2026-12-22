import { ComponentProps, FC, useEffect, useMemo, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { BgBox } from 'components'
import { Button } from 'components/ui/button'
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from 'components/ui/sheet'
import {
  dbList,
  getComicCoverUrl,
  restQueryKeys,
  useDeleteLibraryComicMutation,
  useLibraryListQuery
} from 'services'
import { removeComicFromAccount } from 'services/librarySync'
import { useAppStore, useNewChaptersStore } from 'stores'
import { cn } from 'utils'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { LeftListItem } from './LeftListItem'
import { LeftListSkeleton } from './LeftListSkeleton'

interface LeftListProps extends ComponentProps<'div'> {
  selectedWorkId?: string | null
  onSelectWork?: (workId: string | null) => void
}

export const LeftList: FC<LeftListProps> = ({
  className,
  selectedWorkId,
  onSelectWork,
  ...props
}) => {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const libraryQuery = useLibraryListQuery()
  const newChapters = useNewChaptersStore((state) => state.comics)
  const clearNewChapters = useNewChaptersStore((state) => state.clear)
  const deleteLibraryComicMutation = useDeleteLibraryComicMutation()
  const [removingWorkId, setRemovingWorkId] = useState<string | null>(null)
  const [confirmDeleteWorkId, setConfirmDeleteWorkId] = useState<string | null>(null)
  const hasInitializedSelectionRef = useRef(false)
  const visibleWorks = useMemo(() => libraryQuery.data ?? [], [libraryQuery.data])

  useEffect(() => {
    if (selectedWorkId) {
      hasInitializedSelectionRef.current = true
    }
  }, [selectedWorkId])

  // The mobile drawer is hidden until opened, so the browser would only decode the covers on
  // the first open (blank covers + a hitch mid-animation). Decode them up front, when idle.
  useEffect(() => {
    if (!visibleWorks.length) return
    const idle = window.requestIdleCallback ?? ((callback: () => void) => window.setTimeout(callback, 200))
    const cancelIdle = window.cancelIdleCallback ?? window.clearTimeout
    const handle = idle(() => {
      for (const work of visibleWorks) {
        const image = new Image()
        image.decoding = 'async'
        image.src = getComicCoverUrl(work.comicId)
        void image.decode().catch(() => undefined)
      }
    })
    return () => cancelIdle(handle)
  }, [visibleWorks])

  // On launch, select the comic read most recently (falling back to the first one).
  useEffect(() => {
    if (hasInitializedSelectionRef.current) return
    if (selectedWorkId || !visibleWorks.length) return
    hasInitializedSelectionRef.current = true

    const fallbackId = visibleWorks[0].comicId
    const libraryIds = new Set(visibleWorks.map((work) => work.comicId))

    dbList<{ comicId?: string }>('read_progress', 5000)
      .then((records) => {
        let latest: { comicId: string; updatedAt: string } | null = null
        for (const record of records) {
          const comicId = record.data?.comicId
          if (!comicId || !libraryIds.has(comicId)) continue
          if (!latest || record.updated_at > latest.updatedAt) {
            latest = { comicId, updatedAt: record.updated_at }
          }
        }
        return latest?.comicId ?? fallbackId
      })
      .catch(() => fallbackId)
      .then((comicId) => {
        // The user may have picked a comic while this was loading.
        // Runs once (not cancelled by re-renders); the user may have picked one meanwhile.
        if (!useAppStore.getState().selectedWorkId) onSelectWork?.(comicId)
      })
  }, [selectedWorkId, visibleWorks, onSelectWork])

  const removeWork = async (workId: string) => {
    if (removingWorkId) return

    const nextSelectedWorkId =
      visibleWorks.find((work) => work.comicId !== workId)?.comicId ?? null
    setRemovingWorkId(workId)
    try {
      await removeComicFromAccount(workId)
      await deleteLibraryComicMutation.mutateAsync(workId)
      void clearNewChapters(workId)
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: restQueryKeys.library }),
        queryClient.invalidateQueries({ queryKey: ['rest', 'library', 'comic'] }),
        queryClient.invalidateQueries({ queryKey: ['rest', 'library', 'chapters'] }),
        queryClient.invalidateQueries({ queryKey: ['rest', 'db', 'find', 'read_progress'] })
      ])
      await libraryQuery.refetch()

      if (selectedWorkId === workId) {
        hasInitializedSelectionRef.current = true
        onSelectWork?.(nextSelectedWorkId)
      }
    } catch (error) {
      console.warn('[library] remove failed:', error)
      const title = visibleWorks.find((work) => work.comicId === workId)?.title || workId
      toast.error(t('library.remove.failed', { title }))
      await queryClient.invalidateQueries({ queryKey: restQueryKeys.library })
    } finally {
      setRemovingWorkId(null)
      setConfirmDeleteWorkId((current) => (current === workId ? null : current))
    }
  }

  const confirmDeleteWork = (libraryQuery.data ?? []).find((work) => work.comicId === confirmDeleteWorkId) ?? null
  const confirmDeleteWorkName =
    confirmDeleteWork?.title ||
    confirmDeleteWorkId ||
    ''

  return (
    <BgBox className={cn('min-h-0 overflow-auto', className)} {...props}>
      <div className="divide-y divide-white/10">
        {visibleWorks.map((work) => {
          const workName = work.title || work.comicId
          const coverUrl = getComicCoverUrl(work.comicId)

          return (
            <LeftListItem
              key={work.comicId}
              title={workName}
              coverUrl={coverUrl}
              newChapters={newChapters[work.comicId]?.count}
              onClick={() => {
                hasInitializedSelectionRef.current = true
                void clearNewChapters(work.comicId)
                onSelectWork?.(work.comicId)
              }}
              onRemove={() => setConfirmDeleteWorkId(work.comicId)}
              removing={removingWorkId === work.comicId}
              active={work.comicId === selectedWorkId}
            />
          )
        })}
        {libraryQuery.isPending ? (
          <LeftListSkeleton />
        ) : !visibleWorks.length ? (
          <div className="p-3 text-sm text-muted-foreground">{t('library.empty')}</div>
        ) : null}
      </div>
      <Sheet
        open={Boolean(confirmDeleteWorkId)}
        onOpenChange={(open) => {
          if (!open && !removingWorkId) {
            setConfirmDeleteWorkId(null)
          }
        }}
      >
        <SheetContent side="bottom" showCloseButton={false} className="gap-0">
          <SheetHeader>
            <SheetTitle>{t('library.remove.confirmTitle')}</SheetTitle>
            <SheetDescription>
              {removingWorkId
                ? t('library.remove.removing')
                : t('library.remove.confirmDescription', { title: confirmDeleteWorkName })}
            </SheetDescription>
          </SheetHeader>
          <SheetFooter className="sm:flex-row">
            <Button
              type="button"
              variant="outline"
              onClick={() => setConfirmDeleteWorkId(null)}
              disabled={Boolean(removingWorkId)}
            >
              {t('library.remove.cancel')}
            </Button>
            <Button
              type="button"
              variant="destructive"
              onClick={() => {
                if (!confirmDeleteWorkId) return
                void removeWork(confirmDeleteWorkId)
              }}
              disabled={Boolean(removingWorkId)}
            >
              {removingWorkId ? t('library.remove.removing') : t('library.remove.confirmAction')}
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>
    </BgBox>
  )
}
