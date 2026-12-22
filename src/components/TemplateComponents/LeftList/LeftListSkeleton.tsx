import { Skeleton } from 'components/ui/skeleton'

/** The library list's rows while it loads. */
export const LeftListSkeleton = () => (
  <div className="divide-y divide-white/10" aria-hidden>
    {Array.from({ length: 8 }, (_, index) => (
      <div key={index} className="flex h-14 items-center gap-3 bg-background px-3">
        <Skeleton className="h-10 w-8 shrink-0 rounded-sm bg-foreground/10" />
        <Skeleton className="h-4 flex-1 bg-foreground/10" />
      </div>
    ))}
  </div>
)
