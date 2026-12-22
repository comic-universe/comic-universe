import { FC } from 'react'
import { useTranslation } from 'react-i18next'
import { Download, RefreshCw, X } from 'lucide-react'
import { logoIcon } from 'assets'
import { Button } from 'components/ui/button'
import { openRelease, useAppVersionQuery, useReleaseQuery } from 'services'

export interface AboutWindowProps extends Record<string, unknown> {
  closeSelf?: () => void
  /** Shown as a Settings tab: no frame or close button of its own. */
  embedded?: boolean
}

/** The installed version and the update check: what's new in a newer release, and its download page. */
export const AboutWindow: FC<AboutWindowProps> = ({ closeSelf, embedded = false }) => {
  const { t } = useTranslation()
  const version = useAppVersionQuery().data ?? '…'
  const release = useReleaseQuery()
  const info = release.data

  const status = release.isFetching
    ? t('updates.checking')
    : release.isError
      ? t('updates.unavailable')
      : info === undefined
        ? t('updates.notChecked')
        : info === null
          ? t('updates.noRelease')
          : info.newer
            ? t('updates.available', { version: info.version })
            : t('updates.current')

  return (
    <div
      className={
        embedded
          ? 'flex h-full flex-col'
          : 'absolute inset-0 flex flex-col overflow-hidden bg-background pt-[var(--cu-safe-top,0px)]'
      }
    >
      <header className="flex items-center gap-3 border-b border-border/50 px-4 py-3 sm:px-6">
        <h2 className="min-w-0 flex-1 text-lg font-medium">{t('updates.title')}</h2>
        {!embedded && (
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          className="shrink-0 rounded-full pointer-coarse:size-11"
          onClick={() => closeSelf?.()}
          aria-label={t('updates.close')}
        >
          <X className="size-4 pointer-coarse:size-5" />
        </Button>
        )}
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-[calc(1.5rem+var(--cu-safe-bottom,0px))] pt-6 sm:px-6">
        <div className="flex flex-col items-center gap-2 text-center">
          <img src={logoIcon} alt="Comic Universe" className="h-16 w-auto" />
          <p className="text-sm text-muted-foreground">{t('updates.installed', { version })}</p>
        </div>

        <div className="mt-6 flex flex-col gap-3 rounded-lg border border-border/60 p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm">{status}</p>
            <div className="flex gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="pointer-coarse:h-10"
                disabled={release.isFetching}
                onClick={() => void release.refetch()}
              >
                <RefreshCw className={release.isFetching ? 'animate-spin' : ''} />
                {t('updates.checkNow')}
              </Button>
              {info?.newer && (
                <Button
                  type="button"
                  size="sm"
                  className="bg-yellow-400 text-black hover:bg-yellow-500 pointer-coarse:h-10"
                  onClick={() => void openRelease(info.tag)}
                >
                  <Download />
                  {t('updates.download')}
                </Button>
              )}
            </div>
          </div>
          {info?.newer && info.notes.trim() && (
            <div className="border-t border-border/50 pt-3">
              <h3 className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">
                {t('updates.notes')}
              </h3>
              <p className="whitespace-pre-wrap text-sm leading-relaxed text-foreground/85 [overflow-wrap:anywhere]">
                {info.notes.trim()}
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
