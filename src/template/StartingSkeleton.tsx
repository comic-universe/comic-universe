import { FC, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { cn } from 'utils'
import { LibrarySkeleton } from './LibrarySkeleton'

/** Starting takes a moment: it's only explained when it takes longer than that. */
const EXPLAIN_AFTER_MS = 3_000

/** Before the app's own server answers and the saved session is read. */
export const StartingSkeleton: FC = () => {
  const { t } = useTranslation()
  const [explain, setExplain] = useState(false)

  useEffect(() => {
    const timer = window.setTimeout(() => setExplain(true), EXPLAIN_AFTER_MS)
    return () => window.clearTimeout(timer)
  }, [])

  return (
    <div className="relative size-full">
      <LibrarySkeleton />
      <div className="pointer-events-none absolute inset-0 grid place-items-center p-4">
        <p
          role="status"
          className={cn(
            explain
              ? 'rounded-xl border border-border/60 bg-background p-4 text-center text-sm'
              : 'sr-only'
          )}
        >
          {explain ? t('app.connectingBackend') : null}
        </p>
      </div>
    </div>
  )
}
