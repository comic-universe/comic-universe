import { Skeleton } from 'components/ui/skeleton'
import { ChapterRowsSkeleton } from './ChapterRowsSkeleton'

/** A comic's page while there is no comic to show yet: the same places as the real one. */
export const MainContentSkeleton = () => (
  <div
    className="grid h-full min-h-0 gap-px overflow-hidden"
    style={{ gridTemplateRows: 'auto auto minmax(0, 1fr)' }}
    aria-hidden
  >
    <div className="grid grid-cols-[minmax(0,1fr)_11rem] gap-px overflow-hidden">
      <div className="space-y-3 bg-background p-3">
        <Skeleton className="mx-auto h-8 w-1/2 bg-foreground/10" />
        <Skeleton className="mx-auto h-4 w-1/4 bg-foreground/10" />
        <Skeleton className="mt-6 h-4 w-full bg-foreground/10" />
        <Skeleton className="h-4 w-11/12 bg-foreground/10" />
        <Skeleton className="h-4 w-4/5 bg-foreground/10" />
      </div>
      <div className="bg-background p-1">
        <Skeleton className="aspect-[2/3] w-full rounded-sm bg-foreground/10" />
      </div>
    </div>
    <div className="h-12 bg-background pointer-coarse:h-14" />
    <ChapterRowsSkeleton />
  </div>
)
