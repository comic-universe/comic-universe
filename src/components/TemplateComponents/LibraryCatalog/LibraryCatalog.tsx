import { ComponentProps, FC, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useOpenWindow } from '@pablovsouza/react-window-manager'
import { PanelLeft, Plus } from 'lucide-react'
import { BgBox, IconTooltipButton } from 'components/Common'
import { Button } from 'components/ui/button'
import { Input } from 'components/ui/input'
import { useLibraryNavigation, useRemoveComic } from 'hooks'
import { getSmallComicCoverUrl, useLibraryListQuery } from 'services'
import { useAppStore, useNewChaptersStore, useSettingsStore } from 'stores'
import { cn } from 'utils'
import { CatalogCard } from './CatalogCard'
import { CATALOG_GRID } from './catalogGrid'
import { LibraryCatalogSkeleton } from './LibraryCatalogSkeleton'
import { RemoveComicSheet } from './RemoveComicSheet'

/** Lower case and without accents, so "acao" finds "Ação". */
const searchable = (text: string) =>
  text
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()

/** Covers come in one after another, the last ones together so a big library doesn't drag. */
const ENTER_STEP_MS = 25
const ENTER_STEPS = 20
/** Only covers that can be on screen: the rest come with the page. */
const ENTER_COVERS = 48
const ENTER_MS = ENTER_STEP_MS * ENTER_STEPS + 300

/** Where the whole catalog was scrolled to, for coming back from a comic. */
let lastScroll = 0

/** The library as covers, on the whole window. */
export const LibraryCatalog: FC<ComponentProps<'div'>> = ({ className, ...props }) => {
  const { t } = useTranslation()
  const openWindow = useOpenWindow()
  const { data: comics, isPending } = useLibraryListQuery()
  const newChapters = useNewChaptersStore((state) => state.comics)
  const selectedWorkId = useAppStore((state) => state.selectedWorkId)
  const setSelectedWorkId = useAppStore((state) => state.setSelectedWorkId)
  const setMobileListOpen = useAppStore((state) => state.setMobileListOpen)
  const setLibraryView = useSettingsStore((state) => state.setLibraryView)
  const { openComic, closeLibrary } = useLibraryNavigation()
  const { removingId, askToRemove, sheet } = useRemoveComic((comicId) => {
    if (useAppStore.getState().selectedWorkId === comicId) setSelectedWorkId(null)
  })
  const [filter, setFilter] = useState('')
  const scrollRef = useRef<HTMLDivElement>(null)

  const wanted = searchable(filter.trim())
  const shown = useMemo(
    () => (comics ?? []).filter((comic) => searchable(comic.title || comic.comicId).includes(wanted)),
    [comics, wanted]
  )

  const loaded = !isPending
  useLayoutEffect(() => {
    if (loaded && scrollRef.current) scrollRef.current.scrollTop = lastScroll
  }, [loaded])

  // Only as the catalog opens: covers that a filter brings back are simply there.
  const [entering, setEntering] = useState(true)
  useEffect(() => {
    if (!loaded) return
    const timer = window.setTimeout(() => setEntering(false), ENTER_MS)
    return () => window.clearTimeout(timer)
  }, [loaded])

  const findComics = () => openWindow({ component: 'SearchContentWindow' })
  const showAsList = () => {
    setLibraryView('list')
    // Phones have no room for the list beside the comic: it opens as a drawer.
    if (!window.matchMedia('(min-width: 768px)').matches) setMobileListOpen(true)
    closeLibrary()
  }

  return (
    <BgBox className={cn('flex min-h-0 flex-col overflow-hidden', className)} {...props}>
      <div className="flex flex-wrap items-center gap-2 border-b border-border/50 bg-background px-4 py-2 sm:px-6">
        <h1 className="mr-auto flex items-baseline gap-2 text-lg font-light">
          {t('library.catalog.title')}
          {comics?.length ? <span className="text-sm text-muted-foreground">{comics.length}</span> : null}
        </h1>
        {comics?.length ? (
          <Input
            type="search"
            value={filter}
            onChange={(event) => {
              setFilter(event.target.value)
              scrollRef.current?.scrollTo({ top: 0 })
            }}
            placeholder={t('library.catalog.filter')}
            aria-label={t('library.catalog.filter')}
            className="order-last basis-full sm:order-none sm:w-56 sm:basis-auto"
          />
        ) : null}
        <Button type="button" variant="outline" size="sm" className="pointer-coarse:h-10" onClick={findComics}>
          <Plus />
          {t('library.catalog.find')}
        </Button>
        <IconTooltipButton
          label={t('library.catalog.showAsList')}
          icon={<PanelLeft className="size-4" />}
          onClick={showAsList}
        />
      </div>
      <div
        ref={scrollRef}
        className="min-h-0 flex-1 overflow-y-auto pb-[var(--cu-safe-bottom,0px)]"
        onScroll={(event) => {
          if (!wanted) lastScroll = event.currentTarget.scrollTop
        }}
      >
        {isPending ? (
          <LibraryCatalogSkeleton />
        ) : shown.length ? (
          <ul className={CATALOG_GRID}>
            {shown.map((comic, index) => (
              <CatalogCard
                key={comic.comicId}
                title={comic.title || comic.comicId}
                coverUrl={getSmallComicCoverUrl(comic)}
                newChapters={newChapters[comic.comicId]?.count}
                active={comic.comicId === selectedWorkId}
                removing={removingId === comic.comicId}
                enterDelay={
                  entering && !wanted && index < ENTER_COVERS
                    ? Math.min(index, ENTER_STEPS) * ENTER_STEP_MS
                    : undefined
                }
                onOpen={() => openComic(comic.comicId)}
                onRemove={() => askToRemove(comic.comicId)}
              />
            ))}
          </ul>
        ) : (
          <p className="p-10 text-center text-sm text-muted-foreground">
            {comics?.length ? t('library.catalog.noMatch', { filter: filter.trim() }) : t('library.catalog.empty')}
          </p>
        )}
      </div>
      <RemoveComicSheet {...sheet} />
    </BgBox>
  )
}
