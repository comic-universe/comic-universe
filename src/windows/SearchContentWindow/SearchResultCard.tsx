import { FC } from 'react'
import { useTranslation } from 'react-i18next'
import { Check } from 'lucide-react'
import { logoIcon } from 'assets'
import { getProxiedImageUrl } from 'services'
import { LoadingImage } from 'components/Common/LoadingImage'
import { cn } from 'utils'
import { SearchResultItem } from './pluginApi'

interface SearchResultCardProps {
  item: SearchResultItem
  isSelected: boolean
  alreadyAdded: boolean
  addedLabel: string
  /** 0-100 while the comic is being added. */
  addProgress?: number
  onSelect: (item: SearchResultItem) => void
}

/** Compact cover tile for the results grid; details and adding live in SearchResultDetailsPanel. */
export const SearchResultCard: FC<SearchResultCardProps> = ({
  item,
  isSelected,
  alreadyAdded,
  addedLabel,
  addProgress,
  onSelect
}) => {
  const { t } = useTranslation()
  const cover = item.cover ? getProxiedImageUrl(item.cover) : logoIcon
  const meta = [
    item.languages.slice(0, 3).join(' · '),
    item.chapterCount ? `${item.chapterCount} ${t('searchContent.labels.chaptersShort')}` : ''
  ]
    .filter(Boolean)
    .join('  ·  ')

  return (
    <button
      type="button"
      onClick={() => onSelect(item)}
      className={cn(
        'group flex min-w-0 flex-col gap-1.5 rounded-md p-1.5 text-left transition-colors hover:bg-accent/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary',
        isSelected && 'bg-accent/50 ring-1 ring-primary/60'
      )}
    >
      <div className="relative">
        <LoadingImage
          src={cover}
          fallbackSrc={logoIcon}
          alt={item.title}
          loading="lazy"
          wrapperClassName="aspect-[2/3] w-full overflow-hidden rounded-sm bg-muted/40"
          className="size-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
        />
        {alreadyAdded && (
          <span className="absolute left-1.5 top-1.5 inline-flex items-center gap-1 rounded-full bg-background/85 px-2 py-0.5 text-[10px] font-medium text-primary">
            <Check className="size-3" />
            {addedLabel}
          </span>
        )}
        {addProgress !== undefined && (
          <div className="absolute inset-x-0 bottom-0 h-1 bg-background/60">
            <div
              className="h-full bg-yellow-400 transition-[width] duration-300"
              style={{ width: `${Math.max(4, Math.min(100, Math.round(addProgress)))}%` }}
            />
          </div>
        )}
      </div>
      <h3 className="line-clamp-2 text-sm leading-snug">{item.title}</h3>
      <p className="truncate text-[11px] text-muted-foreground">{item.sourceName || item.pluginName}</p>
      {meta && <p className="truncate text-[11px] text-muted-foreground/80">{meta}</p>}
    </button>
  )
}
