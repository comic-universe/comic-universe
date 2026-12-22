import { FC, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Loader2 } from 'lucide-react'
import { Button } from 'components/ui/button'
import { useAccountSyncStore, useAppStore } from 'stores'
import { LibrarySkeleton } from './LibrarySkeleton'

/** Going in without waiting is offered once the sync takes longer than most. */
const OFFER_SKIP_MS = 4_000

/** The library's shape while the first sync runs. */
export const OpeningSkeleton: FC = () => {
  const { t } = useTranslation()
  const userId = useAppStore((state) => state.account?.websiteUserId ?? null)
  const setSkippedFor = useAccountSyncStore((state) => state.setSkippedFor)
  const comicsBrought = useAccountSyncStore((state) => state.comicsBrought)
  const [offerSkip, setOfferSkip] = useState(false)

  useEffect(() => {
    const timer = window.setTimeout(() => setOfferSkip(true), OFFER_SKIP_MS)
    return () => window.clearTimeout(timer)
  }, [])

  return (
    <div className="relative size-full">
      <LibrarySkeleton />
      {/* Over the list too, so it sits in the middle of the window. */}
      <div className="absolute inset-x-0 top-[calc(3.5rem+var(--cu-safe-top,0px))] bottom-0 grid place-items-center p-4">
        <div className="flex max-w-sm flex-col items-center gap-3 rounded-xl border border-border/60 bg-background p-6 text-center">
          <Loader2 className="size-6 animate-spin text-yellow-400" />
          <div role="status">
            <p className="font-medium">{t('opening.title')}</p>
            <p className="mt-1 text-sm text-muted-foreground">
              {comicsBrought
                ? t('opening.comics', { count: comicsBrought })
                : t('opening.description')}
            </p>
          </div>
          {offerSkip ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="pointer-coarse:h-10"
              onClick={() => setSkippedFor(userId)}
            >
              {t('opening.skip')}
            </Button>
          ) : null}
        </div>
      </div>
    </div>
  )
}
