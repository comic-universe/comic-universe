import { FC, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Loader2 } from 'lucide-react'
import { TopBar } from 'components'
import { Button } from 'components/ui/button'
import { Skeleton } from 'components/ui/skeleton'
import { useAccountSyncStore, useAppStore } from 'stores'

/** Going in without waiting is offered once the sync takes longer than most. */
const OFFER_SKIP_MS = 4_000

/** The library's shape while the first sync runs. The real top bar stays: it moves and closes the window. */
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
      <div className="grid size-full grid-cols-1 grid-rows-[calc(3.5rem+var(--cu-safe-top,0px))_minmax(0,1fr)] gap-px md:grid-cols-[15rem_minmax(0,1fr)]">
        <TopBar className="md:col-span-2" />
        <div className="hidden overflow-hidden bg-background/60 md:block" aria-hidden>
          <Skeleton className="m-4 h-9 bg-foreground/10" />
          {Array.from({ length: 8 }, (_, index) => (
            <div key={index} className="flex h-14 items-center gap-3 px-3">
              <Skeleton className="h-10 w-8 shrink-0 rounded-sm bg-foreground/10" />
              <Skeleton className="h-4 flex-1 bg-foreground/10" />
            </div>
          ))}
        </div>
        <div className="min-h-0 overflow-hidden bg-background/60">
          <div className="p-6" aria-hidden>
            <div className="flex gap-6">
              <div className="flex-1 space-y-3">
                <Skeleton className="h-8 w-2/3 bg-foreground/10" />
                <Skeleton className="h-4 w-1/3 bg-foreground/10" />
                <Skeleton className="h-4 w-full bg-foreground/10" />
                <Skeleton className="h-4 w-5/6 bg-foreground/10" />
              </div>
              <Skeleton className="h-52 w-36 shrink-0 bg-foreground/10" />
            </div>
            <div className="mt-8 space-y-3">
              {Array.from({ length: 10 }, (_, index) => (
                <Skeleton key={index} className="h-10 w-full bg-foreground/10" />
              ))}
            </div>
          </div>
        </div>
      </div>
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
