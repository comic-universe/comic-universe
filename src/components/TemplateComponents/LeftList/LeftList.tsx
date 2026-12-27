import { ComponentProps, FC, useMemo } from 'react'
import { BgBox } from 'components'
import { useRemoveComic } from 'hooks'
import { getSmallComicCoverUrl, useLibraryListQuery } from 'services'
import { useNewChaptersStore } from 'stores'
import { cn } from 'utils'
import { useTranslation } from 'react-i18next'
import { RemoveComicSheet } from '../LibraryCatalog/RemoveComicSheet'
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
  const libraryQuery = useLibraryListQuery()
  const newChapters = useNewChaptersStore((state) => state.comics)
  const visibleWorks = useMemo(() => libraryQuery.data ?? [], [libraryQuery.data])
  const { removingId, askToRemove, sheet } = useRemoveComic((comicId) => {
    if (selectedWorkId !== comicId) return
    onSelectWork?.(visibleWorks.find((work) => work.comicId !== comicId)?.comicId ?? null)
  })

  return (
    <BgBox className={cn('min-h-0 overflow-auto pb-[var(--cu-safe-bottom,0px)]', className)} {...props}>
      <div className="divide-y divide-white/10">
        {visibleWorks.map((work) => {
          const workName = work.title || work.comicId
          const coverUrl = getSmallComicCoverUrl(work)

          return (
            <LeftListItem
              key={work.comicId}
              title={workName}
              coverUrl={coverUrl}
              newChapters={newChapters[work.comicId]?.count}
              onClick={() => onSelectWork?.(work.comicId)}
              onRemove={() => askToRemove(work.comicId)}
              removing={removingId === work.comicId}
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
      <RemoveComicSheet {...sheet} />
    </BgBox>
  )
}
