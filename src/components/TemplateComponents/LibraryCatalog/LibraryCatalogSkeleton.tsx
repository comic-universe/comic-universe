import { Skeleton } from 'components/ui/skeleton'
import { CATALOG_GRID } from './catalogGrid'

/** The catalog's covers while the library loads. */
export const LibraryCatalogSkeleton = () => (
  <div className={CATALOG_GRID} aria-hidden>
    {Array.from({ length: 18 }, (_, index) => (
      <div key={index}>
        <Skeleton className="aspect-[2/3] w-full rounded-lg bg-foreground/10" />
        <Skeleton className="mt-2 h-4 w-3/4 bg-foreground/10" />
      </div>
    ))}
  </div>
)
