import { FC, useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { X } from 'lucide-react'
import { logoIcon } from 'assets'
import { Badge } from 'components/ui/badge'
import { Button } from 'components/ui/button'
import { getProxiedImageUrl } from 'services'
import { LoadingImage } from 'components/Common/LoadingImage'
import { SearchResultDetails, SearchResultItem } from './pluginApi'

interface SearchResultDetailsPanelProps {
  item: SearchResultItem
  details?: SearchResultDetails
  isLoadingDetails: boolean
  alreadyAdded: boolean
  isAdding: boolean
  addProgress?: number
  addProgressMessage?: string
  addLabel: string
  addingLabel: string
  addedLabel: string
  onAdd: (item: SearchResultItem) => void
  onClose: () => void
}

/**
 * Details for one result: a bottom sheet on phones, a side panel on wider windows.
 * Rendered inside the search window (not portalled) so it stacks with the window manager.
 */
export const SearchResultDetailsPanel: FC<SearchResultDetailsPanelProps> = ({
  item,
  details,
  isLoadingDetails,
  alreadyAdded,
  isAdding,
  addProgress,
  addProgressMessage,
  addLabel,
  addingLabel,
  addedLabel,
  onAdd,
  onClose
}) => {
  const { t } = useTranslation()
  const remoteCover = details?.cover || item.cover
  const cover = remoteCover ? getProxiedImageUrl(remoteCover) : logoIcon
  const description = details?.description || item.description
  const chapterCount = details?.chapterCount ?? item.chapterCount
  const progress = Math.max(0, Math.min(100, Math.round(addProgress ?? 0)))

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  return (
    <div className="absolute inset-0 z-30 flex items-end sm:items-stretch sm:justify-end">
      <button
        type="button"
        aria-label={t('searchContent.actions.close')}
        className="absolute inset-0 bg-black/50 animate-in fade-in-0 duration-200"
        onClick={onClose}
      />
      <section
        role="dialog"
        aria-label={item.title}
        className="relative flex max-h-[85%] w-full flex-col overflow-hidden rounded-t-xl border-t bg-popover shadow-2xl animate-in slide-in-from-bottom duration-200 sm:max-h-none sm:w-[26rem] sm:rounded-none sm:border-l sm:border-t-0 sm:slide-in-from-right sm:slide-in-from-bottom-0"
      >
        <div className="flex justify-center pt-2 sm:hidden">
          <span className="h-1 w-10 rounded-full bg-muted-foreground/40" />
        </div>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          className="absolute right-2 top-2 rounded-full pointer-coarse:size-11"
          onClick={onClose}
          aria-label={t('searchContent.actions.close')}
        >
          <X className="size-4 pointer-coarse:size-5" />
        </Button>

        <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4 pt-3 sm:pt-12">
          <div className="flex gap-4">
            <LoadingImage
              src={cover}
              fallbackSrc={logoIcon}
              alt={item.title}
              wrapperClassName="aspect-[2/3] w-28 shrink-0 overflow-hidden rounded-sm bg-muted/40 sm:w-32"
              className="size-full object-cover"
            />
            <div className="flex min-w-0 flex-1 flex-col gap-2 pr-8">
              <h2 className="text-lg leading-tight [overflow-wrap:anywhere]">{item.title}</h2>
              <p className="text-xs text-muted-foreground">{item.sourceName || item.pluginName}</p>
              <div className="flex flex-wrap gap-1">
                {item.languages.map((language) => (
                  <Badge key={language} variant="outline" className="text-[10px]">
                    {language}
                  </Badge>
                ))}
                <Badge variant="outline" className="text-[10px]">
                  {t('searchContent.labels.chapters')}: {isLoadingDetails ? '…' : chapterCount ?? '-'}
                </Badge>
              </div>
            </div>
          </div>

          <p className="mt-4 whitespace-pre-wrap text-sm leading-relaxed text-foreground/85 [overflow-wrap:anywhere]">
            {isLoadingDetails && !description
              ? t('searchContent.search.loadingDetails')
              : description || t('searchContent.labels.noDescription')}
          </p>
        </div>

        <div className="border-t bg-popover px-4 pb-[calc(1rem+var(--cu-safe-bottom,0px))] pt-3 sm:pb-4">
          <Button
            type="button"
            disabled={alreadyAdded || isAdding || isLoadingDetails}
            onClick={() => onAdd(item)}
            className={`h-11 w-full ${alreadyAdded ? '' : 'bg-yellow-400 text-black hover:bg-yellow-500'}`}
          >
            {alreadyAdded ? addedLabel : isAdding ? `${addingLabel} ${progress}%` : addLabel}
          </Button>
          {isAdding && (
            <div className="mt-2 space-y-1">
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                <div
                  className="h-full rounded-full bg-yellow-400 transition-[width] duration-300"
                  style={{ width: `${Math.max(4, progress)}%` }}
                />
              </div>
              <p className="truncate text-[11px] text-muted-foreground">{addProgressMessage || addingLabel}</p>
            </div>
          )}
        </div>
      </section>
    </div>
  )
}
