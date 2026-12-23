import { logoIcon } from 'assets'
import { FC, useEffect, useState } from 'react'
import { LoadingImage } from 'components/Common/LoadingImage'
import { Skeleton } from 'components/ui/skeleton'
import { cn } from 'utils'

interface MainContentHeaderProps {
  /** Not known yet while loading. */
  title?: string
  publisher?: string
  status?: string
  synopsis?: string
  coverUrl?: string
  /** Width over height, when it's known before the cover loads. */
  coverRatio?: number
  /** The comic's details are on their way: shapes instead of stand-in texts. */
  loading?: boolean
  skeletonClassName?: string
}

/** Until a cover's own shape is known. */
const USUAL_COVER_RATIO = 2 / 3

/** The comic's texts beside its cover. The cover's shape sets the height; long texts scroll. */
export const MainContentHeader: FC<MainContentHeaderProps> = ({
  title,
  publisher,
  status,
  synopsis,
  coverUrl,
  coverRatio,
  loading = false,
  skeletonClassName
}) => {
  const [coverFailed, setCoverFailed] = useState(false)
  const [loadedCover, setLoadedCover] = useState<{ url: string; ratio: number } | null>(null)

  useEffect(() => {
    setCoverFailed(false)
  }, [coverUrl])

  const resolvedCoverUrl = !coverFailed && coverUrl ? coverUrl : logoIcon
  const ratio =
    resolvedCoverUrl === logoIcon
      ? USUAL_COVER_RATIO
      : loadedCover?.url === resolvedCoverUrl
        ? loadedCover.ratio
        : (coverRatio ?? USUAL_COVER_RATIO)

  return (
    <div className="grid w-full grid-cols-[minmax(0,1fr)_11rem] gap-px overflow-hidden">
      <div className="relative min-w-0 bg-background">
        <div className="absolute inset-0 grid grid-rows-[auto_minmax(0,1fr)] overflow-hidden">
          <div className="p-3 text-center">
            {title ? (
              <h1 className="break-words text-2xl font-thin leading-tight">{title}</h1>
            ) : (
              <Skeleton className={cn('mx-auto h-7 w-1/2 bg-foreground/10', skeletonClassName)} />
            )}
            {loading ? (
              <Skeleton className={cn('mx-auto mt-2 h-4 w-24 bg-foreground/10', skeletonClassName)} />
            ) : null}
            {!loading && publisher ? <p className="text-sm text-muted-foreground/90">{publisher}</p> : null}
            {!loading && status ? <p className="text-base">{status}</p> : null}
          </div>
          <div className="min-h-0 overflow-y-auto overscroll-contain px-3 pb-3 pr-1 [touch-action:pan-y] [-webkit-overflow-scrolling:touch]">
            {loading ? (
              <div className={cn('space-y-3 pt-1 pr-2', skeletonClassName)} aria-hidden>
                <Skeleton className="h-4 w-full bg-foreground/10" />
                <Skeleton className="h-4 w-11/12 bg-foreground/10" />
                <Skeleton className="h-4 w-4/5 bg-foreground/10" />
              </div>
            ) : (
              <p className="text-sm leading-relaxed whitespace-pre-wrap text-foreground/90">{synopsis || '-'}</p>
            )}
          </div>
        </div>
      </div>
      <div className="w-44 bg-background p-1">
        <LoadingImage
          src={resolvedCoverUrl}
          alt={title ?? ''}
          // Very wide or very tall pictures stop at the limits and keep their shape inside them.
          wrapperClassName="max-h-96 min-h-44 w-full transition-[aspect-ratio] duration-200 motion-reduce:transition-none"
          wrapperStyle={{ aspectRatio: ratio }}
          className="absolute inset-0 size-full rounded-sm object-contain"
          onLoad={({ currentTarget: { naturalWidth, naturalHeight } }) => {
            if (naturalWidth && naturalHeight) {
              setLoadedCover({ url: resolvedCoverUrl, ratio: naturalWidth / naturalHeight })
            }
          }}
          onError={() => setCoverFailed(true)}
        />
      </div>
    </div>
  )
}
