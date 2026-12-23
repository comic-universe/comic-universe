import { FC, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Trash2 } from 'lucide-react'
import { logoIcon } from 'assets'
import { LoadingImage } from 'components/Common/LoadingImage'
import { cn } from 'utils'

interface CatalogCardProps {
  title: string
  coverUrl: string
  /** Chapters that arrived since the comic was last opened. */
  newChapters?: number
  active: boolean
  removing: boolean
  /** Comes in after this many milliseconds; undefined: is simply there. */
  enterDelay?: number
  onOpen: () => void
  onRemove: () => void
}

export const CatalogCard: FC<CatalogCardProps> = ({
  title,
  coverUrl,
  newChapters,
  active,
  removing,
  enterDelay,
  onOpen,
  onRemove
}) => {
  const { t } = useTranslation()
  const [noCover, setNoCover] = useState(false)
  return (
    <li
      className={cn(
        'flex min-w-0 flex-col',
        enterDelay !== undefined &&
          'animate-in fade-in-0 zoom-in-95 slide-in-from-bottom-4 fill-mode-backwards duration-300 ease-out motion-reduce:animate-none'
      )}
      style={enterDelay ? { animationDelay: `${enterDelay}ms` } : undefined}
    >
      <button
        type="button"
        onClick={onOpen}
        aria-label={title}
        className="group relative block w-full rounded-lg outline-none"
      >
        <LoadingImage
          src={coverUrl}
          fallbackSrc={logoIcon}
          alt=""
          decoding="async"
          draggable={false}
          wrapperClassName={cn(
            'aspect-[2/3] overflow-hidden rounded-lg border border-white/10 bg-black/30 transition-shadow',
            'group-hover:ring-2 group-hover:ring-yellow-400/70 group-focus-visible:ring-2 group-focus-visible:ring-yellow-400',
            active && 'ring-2 ring-primary'
          )}
          onError={() => setNoCover(true)}
          // Covers stretch to the card: whole and without empty space. The logo that stands in
          // for a missing one keeps its shape.
          className={cn('size-full', noCover ? 'object-contain p-3' : 'object-fill')}
        />
        {newChapters ? (
          <span
            className="absolute right-1.5 top-1.5 rounded-full bg-primary px-2 py-0.5 text-xs font-semibold text-primary-foreground shadow-md shadow-black/50"
            title={t('library.newChapters.title', { count: newChapters })}
          >
            <span aria-hidden>{t('library.newChapters.badge', { count: newChapters })}</span>
            <span className="sr-only">{t('library.newChapters.title', { count: newChapters })}</span>
          </span>
        ) : null}
      </button>
      <div className="flex items-start gap-1 pt-1.5">
        <p className="line-clamp-2 min-w-0 flex-1 text-sm leading-snug [overflow-wrap:anywhere]" title={title}>
          {title}
        </p>
        <button
          type="button"
          disabled={removing}
          onClick={onRemove}
          aria-label={t('library.remove.buttonLabel', { title })}
          className="grid size-7 shrink-0 place-items-center rounded-sm text-muted-foreground hover:bg-destructive/10 hover:text-destructive disabled:opacity-50 pointer-coarse:size-10"
        >
          <Trash2 className="size-4" />
        </button>
      </div>
    </li>
  )
}
