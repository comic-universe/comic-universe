import { FC } from 'react'
import { Trash2 } from 'lucide-react'
import { logoIcon } from 'assets'
import { Button } from 'components/ui/button'
import { cn } from 'utils'
import { useTranslation } from 'react-i18next'

interface LeftListItemProps {
  title: string
  coverUrl?: string
  progress?: string
  onClick?: () => void
  onRemove?: () => void
  removing?: boolean
  active?: boolean
}

export const LeftListItem: FC<LeftListItemProps> = ({
  title,
  coverUrl,
  progress,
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
        <img
          src={coverUrl || logoIcon}
          alt=""
          width={32}
          height={40}
          decoding="async"
          draggable={false}
          onError={(event) => {
            const image = event.currentTarget
            if (image.dataset.fallback) return
            image.dataset.fallback = 'true'
            image.src = logoIcon
          }}
          className="h-10 w-8 shrink-0 rounded-sm border border-white/10 bg-black/20 object-cover"
        />
        <span className="truncate">{title}</span>
        {progress ? <span className="text-xs text-muted-foreground">{progress}</span> : null}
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
