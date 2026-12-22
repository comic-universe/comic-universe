import { FC } from 'react'
import { Trash2 } from 'lucide-react'
import { logoIcon } from 'assets'
import { Button } from 'components/ui/button'
import { cn } from 'utils'
import { LoadingImage } from 'components/Common/LoadingImage'
import { useTranslation } from 'react-i18next'

interface LeftListItemProps {
  title: string
  coverUrl?: string
  progress?: string
  /** Chapters that arrived since the comic was last opened. */
  newChapters?: number
  onClick?: () => void
  onRemove?: () => void
  removing?: boolean
  active?: boolean
}

export const LeftListItem: FC<LeftListItemProps> = ({
  title,
  coverUrl,
  progress,
  newChapters,
  onClick,
  onRemove,
  removing,
  active
}) => {
  const { t } = useTranslation()
  return (
    <div
      className={cn(
        'flex items-center gap-1 bg-background px-1',
        active ? 'bg-primary/35 ring-1 ring-primary/70 shadow-[0_0_18px_-8px_hsl(var(--primary))]' : ''
      )}
    >
      <Button
        type="button"
        variant="ghost"
        onClick={onClick}
        className={cn(
          'flex h-14 min-w-0 flex-1 items-center justify-start gap-3 rounded-none bg-transparent px-2 text-left text-sm hover:bg-accent/50',
          active ? 'text-foreground' : ''
        )}
      >
        {/* A plain <img> (not Avatar): Avatar shows its fallback until its own JS loader
            finishes, so covers popped in on every mount even when already cached. */}
        <LoadingImage
          src={coverUrl || logoIcon}
          fallbackSrc={logoIcon}
          alt=""
          width={32}
          height={40}
          decoding="async"
          draggable={false}
          wrapperClassName="h-10 w-8 shrink-0 overflow-hidden rounded-sm border border-white/10 bg-black/20"
          className="size-full object-cover"
        />
        <span className="truncate">{title}</span>
        {progress ? <span className="text-xs text-muted-foreground">{progress}</span> : null}
        {newChapters ? (
          <span
            className="ml-auto shrink-0 rounded-full bg-primary px-2 py-0.5 text-xs font-semibold text-primary-foreground"
            title={t('library.newChapters.title', { count: newChapters })}
            aria-label={t('library.newChapters.title', { count: newChapters })}
          >
            {t('library.newChapters.badge', { count: newChapters })}
          </span>
        ) : null}
      </Button>
      {onRemove ? (
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          disabled={removing}
          onClick={(event) => {
            event.stopPropagation()
            onRemove()
          }}
          className="h-8 w-8 shrink-0 rounded-sm text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
          aria-label={t('library.remove.buttonLabel', { title })}
        >
          <Trash2 className="size-4" />
        </Button>
      ) : null}
    </div>
  )
}
