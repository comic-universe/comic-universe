import { FC } from 'react'
import { useTranslation } from 'react-i18next'
import { Download, RefreshCw } from 'lucide-react'
import { Button } from 'components/ui/button'
import { downloadRelease, openRelease, useBetaUpdates, useReleaseQuery } from 'services'
import { useSettingsStore } from 'stores'
import { OnOffRow } from '../SettingsWindow/OnOffRow'

/** The update check: what's new in a newer release, its installer for this system, and whether betas count. */
export const UpdateStatus: FC = () => {
  const { t } = useTranslation()
  const release = useReleaseQuery()
  const info = release.data
  const betas = useBetaUpdates()
  const setBetaUpdates = useSettingsStore((state) => state.setBetaUpdates)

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
    <div className="flex flex-col gap-3 rounded-lg border border-border/60 p-4">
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
              onClick={() => void (info.installer ? downloadRelease(info.tag) : openRelease(info.tag))}
            >
              <Download />
              {t('updates.download')}
            </Button>
          )}
        </div>
      </div>
      {info?.newer && info.notes.trim() && (
        <div className="border-t border-border/50 pt-3">
          <h4 className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">
            {t('updates.notes')}
          </h4>
          <p className="whitespace-pre-wrap text-sm leading-relaxed text-foreground/85 [overflow-wrap:anywhere]">
            {info.notes.trim()}
          </p>
        </div>
      )}
      {info?.newer && info.installer && (
        <button
          type="button"
          className="self-start text-xs text-muted-foreground underline-offset-2 hover:underline pointer-coarse:min-h-10"
          onClick={() => void openRelease(info.tag)}
        >
          {t('updates.allDownloads')}
        </button>
      )}
      <div className="-mb-4 border-t border-border/50">
        <OnOffRow
          label={t('updates.betas')}
          description={t('updates.betasDescription')}
          value={betas}
          onChange={setBetaUpdates}
        />
      </div>
    </div>
  )
}
