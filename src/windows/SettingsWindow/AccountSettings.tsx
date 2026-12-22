import { FC, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Loader2, LogOut, RefreshCw } from 'lucide-react'
import { Button } from 'components/ui/button'
import { useAccountSync, useSyncActivity } from 'hooks'
import { openAccountPage, useClearAccountSessionMutation } from 'services'
import {
  SYNC_INTERVALS,
  type SyncInterval,
  useAccountSyncStore,
  useAppStore,
  useSettingsStore
} from 'stores'
import { relativeTime } from 'utils'
import { OnOffRow } from './OnOffRow'
import { OptionGroup } from './OptionGroup'
import { SettingRow } from './SettingRow'
import { SettingsSection } from './SettingsSection'

/** Who is signed in, how often this device syncs, and signing out. */
export const AccountSettings: FC<{ onSignedOut?: () => void }> = ({ onSignedOut }) => {
  const { t, i18n } = useTranslation()
  const account = useAppStore((state) => state.account)
  const logout = useAppStore((state) => state.logout)
  const clearSession = useClearAccountSessionMutation()
  const everyMinutes = useSettingsStore((state) => state.syncEveryMinutes)
  const setEveryMinutes = useSettingsStore((state) => state.setSyncEveryMinutes)
  const onOpen = useSettingsStore((state) => state.syncOnOpen)
  const setOnOpen = useSettingsStore((state) => state.setSyncOnOpen)
  const whileReading = useSettingsStore((state) => state.syncWhileReading)
  const setWhileReading = useSettingsStore((state) => state.setSyncWhileReading)
  const lastSyncedAt = useAccountSyncStore((state) => state.lastSyncedAt)
  const syncing = useSyncActivity()
  const runSync = useAccountSync()
  const [confirmSignOut, setConfirmSignOut] = useState(false)

  const syncNow = async () => {
    const ok = await runSync({ force: true })
    if (ok) toast.success(t('topbar.menu.synced'))
    else toast.error(t('topbar.menu.syncFailed'))
  }

  const signOut = async () => {
    // Waiting readings go first, so nothing read here is lost.
    await runSync().catch(() => false)
    await clearSession.mutateAsync().catch(() => undefined)
    logout()
    onSignedOut?.()
  }

  const name = account?.displayName || account?.username || account?.email

  return (
    <SettingsSection title={t('settings.account.title')} lead={t('settings.account.lead')}>
      <SettingRow
        label={name ?? t('topbar.menu.user.notSignedIn')}
        description={
          account ? (
            <>
              {account.email}
              <br />
              {t('settings.account.device', { name: account.deviceName })}
            </>
          ) : undefined
        }
      >
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="pointer-coarse:h-10"
          onClick={() => void openAccountPage().catch(() => undefined)}
        >
          {t('settings.account.manage')}
        </Button>
      </SettingRow>
      <SettingRow
        label={t('settings.account.autoSync')}
        description={t('settings.account.autoSyncDescription')}
      >
        <OptionGroup<SyncInterval>
          label={t('settings.account.autoSync')}
          value={everyMinutes}
          onChange={setEveryMinutes}
          options={SYNC_INTERVALS.map((minutes) => ({
            value: minutes,
            label:
              minutes === 0
                ? t('settings.account.manualOnly')
                : minutes >= 60
                  ? t('settings.common.everyHours', { count: minutes / 60 })
                  : t('settings.common.everyMinutes', { count: minutes })
          }))}
        />
      </SettingRow>
      <OnOffRow
        label={t('settings.account.onOpen')}
        description={t('settings.account.onOpenDescription')}
        value={onOpen}
        onChange={setOnOpen}
      />
      <OnOffRow
        label={t('settings.account.whileReading')}
        description={t('settings.account.whileReadingDescription')}
        value={whileReading}
        onChange={setWhileReading}
      />
      <SettingRow
        label={t('topbar.menu.syncNow')}
        description={
          syncing
            ? t('topbar.menu.syncing')
            : lastSyncedAt
              ? t('settings.account.lastSynced', { when: relativeTime(lastSyncedAt, i18n.language) })
              : t('settings.account.notSyncedYet')
        }
      >
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="pointer-coarse:h-10"
          disabled={!account || syncing}
          onClick={() => void syncNow()}
        >
          {syncing ? <Loader2 className="size-4 animate-spin" /> : <RefreshCw className="size-4" />}
          {t('topbar.menu.syncNow')}
        </Button>
      </SettingRow>
      {account ? (
        <SettingRow
          label={t('settings.account.signOut')}
          description={t('settings.account.signOutDescription')}
        >
          {confirmSignOut ? (
            <div className="flex gap-2">
              <Button
                type="button"
                variant="destructive"
                size="sm"
                className="pointer-coarse:h-10"
                disabled={clearSession.isPending}
                onClick={() => void signOut()}
              >
                {clearSession.isPending ? <Loader2 className="size-4 animate-spin" /> : null}
                {t('settings.account.signOutConfirm')}
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="pointer-coarse:h-10"
                onClick={() => setConfirmSignOut(false)}
              >
                {t('settings.common.cancel')}
              </Button>
            </div>
          ) : (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="pointer-coarse:h-10"
              onClick={() => setConfirmSignOut(true)}
            >
              <LogOut className="size-4" />
              {t('settings.account.signOut')}
            </Button>
          )}
        </SettingRow>
      ) : null}
    </SettingsSection>
  )
}
