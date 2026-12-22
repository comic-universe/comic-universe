import { ReactNode } from 'react'
import { Info, Puzzle, Power, RefreshCw, Settings2, UserRound } from 'lucide-react'

export interface AppMenuItem {
  icon: ReactNode
  labelKey: string
  withBorder?: boolean
  disabled?: boolean
  /** Keeps the menu open when the row is used. */
  keepOpen?: boolean
  onClick?: () => void
}

export const createMenuItems = ({
  onOpenAbout,
  onOpenPlugins,
  onSyncNow,
  syncing = false,
  onCloseApp
}: {
  onOpenAbout: () => void
  onOpenPlugins: () => void
  /** Present when signed in: syncs with the account now. */
  onSyncNow?: () => void
  syncing?: boolean
  onCloseApp: () => void
}): AppMenuItem[] => [
  {
    icon: <Info className="size-5 min-w-5" />,
    labelKey: 'topbar.menu.aboutApp',
    onClick: onOpenAbout
  },
  {
    icon: <Settings2 className="size-5 min-w-5" />,
    labelKey: 'topbar.menu.settings'
  },
  {
    icon: <UserRound className="size-5 min-w-5" />,
    labelKey: 'topbar.menu.userSettings'
  },
  {
    icon: <Puzzle className="size-5 min-w-5" />,
    labelKey: 'topbar.menu.plugins',
    onClick: onOpenPlugins
  },
  ...(onSyncNow
    ? [
        {
          icon: <RefreshCw className={`size-5 min-w-5 ${syncing ? 'animate-spin' : ''}`} />,
          labelKey: syncing ? 'topbar.menu.syncing' : 'topbar.menu.syncNow',
          disabled: syncing,
          keepOpen: true,
          onClick: onSyncNow
        }
      ]
    : []),
  {
    icon: <Power className="size-5 min-w-5" />,
    labelKey: 'topbar.menu.closeApp',
    withBorder: false,
    onClick: onCloseApp
  }
]
