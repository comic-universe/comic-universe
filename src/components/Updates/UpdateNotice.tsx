import { FC, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Sparkles, X } from 'lucide-react'
import { useOpenWindow } from '@pablovsouza/react-window-manager'
import {
  dismissReleaseTag,
  getDismissedReleaseTag,
  isOlderVersion,
  useAppVersionQuery,
  useReleaseQuery
} from 'services'
import { useAccountSyncStore } from 'stores'
import { cn } from 'utils'

/**
 * A small notice while a newer release is out; dismissed until the next one. It stays when the
 * website no longer works with this version.
 */
export const UpdateNotice: FC = () => {
  const { t } = useTranslation()
  const openWindow = useOpenWindow()
  const { data: release } = useReleaseQuery()
  const [dismissed, setDismissed] = useState(getDismissedReleaseTag)

  const version = useAppVersionQuery().data
  const minimum = useAccountSyncStore((state) => state.minimumAppVersion)
  const required = Boolean(version && minimum && isOlderVersion(version, minimum))

  if (!required && (!release?.newer || dismissed === release.tag)) return null

  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-[calc(1rem+var(--cu-safe-bottom,0px))] z-40 flex justify-center px-3">
      <div className="pointer-events-auto flex max-w-full items-center gap-1 rounded-full border border-yellow-400/40 bg-popover py-1 pl-4 pr-1 text-sm shadow-xl shadow-black/40 animate-in fade-in-0 slide-in-from-bottom-4 duration-300">
        <Sparkles className="size-4 shrink-0 text-yellow-400" />
        <button
          type="button"
          className={cn(
            'min-w-0 px-2 py-1.5 text-left hover:underline pointer-coarse:py-2.5',
            !required && 'truncate'
          )}
          onClick={() => openWindow({ component: 'SettingsWindow', props: { tab: 'about' } })}
        >
          {required || !release ? t('updates.required') : t('updates.available', { version: release.version })}
        </button>
        {!required && release && (
          <button
            type="button"
            aria-label={t('updates.dismiss')}
            className="grid size-8 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-accent/50 pointer-coarse:size-10"
            onClick={() => {
              dismissReleaseTag(release.tag)
              setDismissed(release.tag)
            }}
          >
            <X className="size-4" />
          </button>
        )}
      </div>
    </div>
  )
}
