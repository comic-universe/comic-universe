import { getCurrentWindow } from '@tauri-apps/api/window'
import { useOpenWindow } from '@pablovsouza/react-window-manager'
import { Avatar, AvatarFallback, AvatarImage } from 'components/ui/avatar'
import { Sheet, SheetContent, SheetDescription, SheetTitle, SheetTrigger } from 'components/ui/sheet'
import { FC, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import { useAccountSync, useSyncActivity } from 'hooks'
import { toast } from 'sonner'
import { useTranslation } from 'react-i18next'
import { useAppStore } from 'stores'
import { isCoarsePointer } from 'utils'
import { AppMenuHeader } from './AppMenuHeader'
import { createMenuItems } from './AppMenuItems'
import { AppMenuRow } from './AppMenuRow'

export const AppMenuSheet: FC = () => {
  const { t } = useTranslation()
  const account = useAppStore((state) => state.account)
  const accountHydrated = useAppStore((state) => state.accountHydrated)
  const openWindow = useOpenWindow()
  const [open, setOpen] = useState(false)
  const syncing = useSyncActivity()
  const runSync = useAccountSync()

  const handleSyncNow = async () => {
    const ok = await runSync({ force: true })
    if (ok) toast.success(t('topbar.menu.synced'))
    else toast.error(t('topbar.menu.syncFailed'))
  }

  const profileName =
    account?.displayName || account?.username || account?.email || t('topbar.menu.user.guest')
  const profileEmail = account?.email || t('topbar.menu.user.notSignedIn')
  const avatarFallback =
    profileName
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase() ?? '')
      .join('') || 'U'

  const handleCloseApp = async () => {
    try {
      await getCurrentWindow().close()
    } catch (error) {
      console.error('[AppMenuSheet] Failed to close current window', error)
    }
  }

  const menuItems = createMenuItems({
    onOpenSettings: (tab) => openWindow({ component: 'SettingsWindow', props: { tab } }),
    onSyncNow: account ? () => void handleSyncNow() : undefined,
    syncing,
    onCloseApp: () => void handleCloseApp()
  })

  return (
    <div data-no-window-drag className="absolute bottom-3 right-3 z-10">
      {/* On touch, a modal sheet restyles the whole page on open/close, which stutters. */}
      <Sheet modal={!isCoarsePointer} open={open} onOpenChange={setOpen}>
        <SheetTrigger asChild>
          <button
            type="button"
            className="rounded-full ring-0 outline-none transition hover:opacity-90 focus-visible:ring-2 focus-visible:ring-white/40"
            aria-label={
              syncing
                ? `${t('topbar.menu.openMenu')} (${t('plugins.sync.syncing')})`
                : t('topbar.menu.openMenu')
            }
            title={syncing ? t('plugins.sync.syncing') : undefined}
          >
            <Avatar className="size-8 border border-white/25 bg-white/15">
              <AvatarImage src={undefined} alt={profileName} />
              <AvatarFallback className="bg-white/20 text-xs font-semibold text-white">
                {syncing ? (
                  <RefreshCw aria-hidden className="size-4 animate-spin" />
                ) : accountHydrated ? (
                  avatarFallback
                ) : null}
              </AvatarFallback>
            </Avatar>
          </button>
        </SheetTrigger>

        <SheetContent
          side="right"
          showCloseButton={false}
          className="w-[252px] gap-px border-l border-border/60 bg-background/95 p-0 shadow-2xl shadow-black/40 supports-[backdrop-filter]:bg-background/82 supports-[backdrop-filter]:backdrop-blur-xl"
        >
          <AppMenuHeader
            profileName={profileName}
            profileEmail={profileEmail}
            avatarFallback={avatarFallback}
          />
          <SheetTitle className="sr-only">{t('topbar.menu.title')}</SheetTitle>
          <SheetDescription className="sr-only">
            {t('topbar.menu.openMenu')}
          </SheetDescription>

          <div className="py-0.5">
            {menuItems.map((item) => (
              <AppMenuRow
                key={item.labelKey}
                icon={item.icon}
                label={t(item.labelKey)}
                onClick={
                  item.onClick &&
                  (() => {
                    if (!item.keepOpen) setOpen(false)
                    item.onClick?.()
                  })
                }
                disabled={item.disabled}
                withBorder={item.withBorder}
              />
            ))}
          </div>
        </SheetContent>
      </Sheet>
    </div>
  )
}
