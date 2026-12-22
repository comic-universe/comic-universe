import { Skeleton } from 'components/ui/skeleton'
import { cn } from 'utils'

/** The chapter list while it loads. */
export const ChapterRowsSkeleton = ({ className }: { className?: string }) => (
  <div className={cn('min-h-0 space-y-px overflow-hidden', className)} aria-hidden>
    {Array.from({ length: 12 }, (_, index) => (
      <div key={index} className="flex h-11 items-center gap-4 bg-background px-3">
        <Skeleton className="h-4 w-10 bg-foreground/10" />
        <Skeleton className="h-4 flex-1 bg-foreground/10" />
        <Skeleton className="h-4 w-16 bg-foreground/10" />
      </div>
    ))}
  </div>
)
