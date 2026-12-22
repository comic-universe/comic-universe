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
  /** The comic's details are on their way: shapes instead of stand-in texts. */
  loading?: boolean
  skeletonClassName?: string
}

export const MainContentHeader: FC<MainContentHeaderProps> = ({
  title,
  publisher,
  status,
  synopsis,
  coverUrl,
  loading = false,
  skeletonClassName
}) => {
  const [coverFailed, setCoverFailed] = useState(false)

  useEffect(() => {
    setCoverFailed(false)
  }, [coverUrl])

  const resolvedCoverUrl = !coverFailed && coverUrl ? coverUrl : logoIcon

  return (
    <div className="grid h-full max-h-72 min-h-0 w-full grid-cols-[minmax(0,1fr)_11rem] gap-px overflow-hidden">
      <div className="grid min-h-0 min-w-0 grid-rows-[auto_minmax(0,1fr)] overflow-hidden bg-background">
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
      <div className="w-44 overflow-hidden bg-background p-1">
        <LoadingImage
          src={resolvedCoverUrl}
          alt={title ?? ''}
          wrapperClassName="size-full"
          className="h-full w-full rounded-sm object-contain object-center"
          onError={() => setCoverFailed(true)}
        />
      </div>
    </div>
  )
}
