import { FC } from 'react'
import { useTranslation } from 'react-i18next'
import { Bookmark, Pause, Play, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from 'components/ui/button'
import {
  useDownloadActionMutation,
  useDownloadSettingsQuery,
  useDownloadsQuery,
  useSaveDownloadSettingsMutation,
  type DownloadStatus,
  type TorrentNetwork
} from 'services'
import { OptionGroup } from './OptionGroup'
import { SettingRow } from './SettingRow'
import { SettingsSection } from './SettingsSection'

const formatBytes = (bytes: number): string => {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`
}

const DownloadRow: FC<{ download: DownloadStatus }> = ({ download }) => {
  const { t } = useTranslation()
  const action = useDownloadActionMutation()
  const { progress, state } = download
  const percent = progress && progress.total > 0 ? Math.floor((progress.downloaded / progress.total) * 100) : 0
  const running = state === 'queued' || state === 'starting' || state === 'downloading'
  const amount = !progress
    ? ''
    : download.kind === 'pages'
      ? t('settings.downloads.pageProgress', { done: progress.downloaded, count: progress.total })
      : `${formatBytes(progress.downloaded)} / ${formatBytes(progress.total)}`
  const run = (kind: 'pause' | 'resume' | 'remove' | 'keep') =>
    action.mutate(
      { action: kind, download },
      { onError: (error) => toast.error(t('settings.downloads.actionFailed'), { description: error.message }) }
    )

  return (
    <li className="border-b border-border/40 py-3 last:border-b-0">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <div className="min-w-0 flex-[1_1_12rem]">
          <p className="truncate text-sm font-medium">{download.title || download.chapterSiteId}</p>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {t(`settings.downloads.states.${state}`)}
            {download.kind ? ` · ${t(`settings.downloads.kinds.${download.kind}`)}` : ''}
            {amount ? ` · ${amount}` : ''}
            {!download.keep ? ` · ${t('settings.downloads.streamed')}` : null}
            {download.keep && state === 'complete' ? ` · ${t('settings.downloads.kept')}` : null}
          </p>
          {download.error ? <p className="mt-0.5 text-xs text-red-300">{download.error}</p> : null}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {!download.keep && (
            <Button type="button" variant="ghost" size="sm" disabled={action.isPending} onClick={() => run('keep')}>
              <Bookmark className="size-4" />
              {t('settings.downloads.keep')}
            </Button>
          )}
          {running ? (
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              className="pointer-coarse:size-11"
              disabled={action.isPending}
              onClick={() => run('pause')}
              aria-label={t('settings.downloads.pause')}
              title={t('settings.downloads.pause')}
            >
              <Pause className="size-4" />
            </Button>
          ) : state !== 'complete' ? (
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              className="pointer-coarse:size-11"
              disabled={action.isPending}
              onClick={() => run('resume')}
              aria-label={t('settings.downloads.resume')}
              title={t('settings.downloads.resume')}
            >
              <Play className="size-4" />
            </Button>
          ) : null}
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            className="pointer-coarse:size-11"
            disabled={action.isPending}
            onClick={() => run('remove')}
            aria-label={t('settings.downloads.remove')}
            title={t('settings.downloads.remove')}
          >
            <Trash2 className="size-4" />
          </Button>
        </div>
      </div>
      {state !== 'complete' && progress ? (
        <div
          className="mt-2 h-1.5 overflow-hidden rounded-full bg-foreground/10"
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent}
        >
          <div className="h-full rounded-full bg-yellow-400 transition-[width] duration-500" style={{ width: `${percent}%` }} />
        </div>
      ) : null}
    </li>
  )
}

/** Chapters being saved for offline or given as files: what's downloading or kept, and the torrent network. */
export const DownloadSettings: FC = () => {
  const { t } = useTranslation()
  const downloads = useDownloadsQuery()
  const settings = useDownloadSettingsQuery()
  const save = useSaveDownloadSettingsMutation()
  const network = settings.data?.torrentNetwork ?? 'wifiOnly'
  const list = downloads.data ?? []

  return (
    <SettingsSection title={t('settings.tabs.downloads')} lead={t('settings.downloads.lead')}>
      <SettingRow label={t('settings.downloads.network.label')} description={t('settings.downloads.network.description')}>
        <OptionGroup<TorrentNetwork>
          label={t('settings.downloads.network.label')}
          value={network}
          disabled={!settings.data || save.isPending}
          options={[
            { value: 'wifiOnly', label: t('settings.downloads.network.wifiOnly') },
            { value: 'any', label: t('settings.downloads.network.any') }
          ]}
          onChange={(value) =>
            save.mutate(value, { onError: () => toast.error(t('settings.downloads.actionFailed')) })
          }
        />
      </SettingRow>
      <div className="pt-4">
        <p className="text-sm font-medium">{t('settings.downloads.listTitle')}</p>
        {downloads.isLoading ? null : list.length === 0 ? (
          <p className="mt-2 text-xs text-muted-foreground">{t('settings.downloads.empty')}</p>
        ) : (
          <ul className="mt-1">
            {list.map((download) => (
              <DownloadRow key={download.id} download={download} />
            ))}
          </ul>
        )}
      </div>
    </SettingsSection>
  )
}
