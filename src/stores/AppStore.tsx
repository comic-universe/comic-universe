import { create } from 'zustand'

export interface AccountSession {
  token: string
  expiresAt: string
  deviceName: string
  email: string
  websiteUserId: string
  username?: string | null
  displayName?: string | null
}

interface AppStore {
  theme: string
  setTheme: (newTheme: string) => void
  wallpaper: string
  setWallpaper: (newWallpaper: string) => void
  account: AccountSession | null
  accountHydrated: boolean
  /** The account saved from before when the app opened; null when it opened signed out. */
  accountAtOpen: string | null
  hydrateAccount: (account: AccountSession | null) => void
  setAccount: (account: AccountSession | null) => void
  logout: () => void
  isMobileListOpen: boolean
  setMobileListOpen: (open: boolean) => void
  selectedWorkId: string | null
  setSelectedWorkId: (workId: string | null) => void
  /** A plugin address waiting for the user to confirm the install (from a link or the form). */
  pendingPluginAddress: string | null
  /** Settings from the plugin's setup page that came with the link. */
  pendingPluginConfig: string | null
  requestPluginInstall: (address: string, config?: string) => void
  clearPluginInstall: () => void
}

export const useAppStore = create<AppStore>((set) => ({
  theme: 'dark',
  setTheme: (newTheme: string) => set({ theme: newTheme }),
  wallpaper: 'starrySky',
  setWallpaper: (newWallpaper: string) => set({ wallpaper: newWallpaper }),
  account: null,
  accountHydrated: false,
  accountAtOpen: null,
  hydrateAccount: (account: AccountSession | null) =>
    set({ account, accountHydrated: true, accountAtOpen: account?.websiteUserId ?? null }),
  setAccount: (account: AccountSession | null) =>
    set(account ? { account } : { account, accountAtOpen: null }),
  logout: () => set({ account: null, accountAtOpen: null }),
  isMobileListOpen: false,
  setMobileListOpen: (open: boolean) => set({ isMobileListOpen: open }),
  selectedWorkId: null,
  setSelectedWorkId: (selectedWorkId: string | null) => set({ selectedWorkId }),
  pendingPluginAddress: null,
  pendingPluginConfig: null,
  requestPluginInstall: (address: string, config?: string) =>
    set({ pendingPluginAddress: address, pendingPluginConfig: config ?? null }),
  clearPluginInstall: () => set({ pendingPluginAddress: null, pendingPluginConfig: null })
}))
