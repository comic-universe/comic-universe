import { create } from 'zustand'
import { persist } from 'zustand/middleware'

export type AppLanguage = 'auto' | 'en' | 'es' | 'pt-BR' | 'pt-PT'
/** A background that comes with the app, or one of the user's own images (services/wallpapers). */
export type AppWallpaper = 'starrySky' | 'default' | `custom:${string}`

export const customWallpaper = (id: string): AppWallpaper => `custom:${id}`
export const customWallpaperId = (wallpaper: AppWallpaper): string | null =>
  wallpaper.startsWith('custom:') ? wallpaper.slice('custom:'.length) : null

/** How often the account syncs on its own, in minutes; 0 only syncs when asked. */
export const SYNC_INTERVALS = [15, 30, 60, 0] as const
/** How often the library is checked for new chapters, in hours; 0 never checks on its own. */
export const NEW_CHAPTER_INTERVALS = [1, 3, 6, 12, 24, 0] as const

/** The library beside the comic, or as covers on the whole window, opened from the top bar. */
export type LibraryView = 'list' | 'catalog'
/** What shows first: the catalog, the comic read last, or the first one of the library. */
export type OpenTo = 'library' | 'lastRead' | 'first'

export type SyncInterval = (typeof SYNC_INTERVALS)[number]
export type NewChapterInterval = (typeof NEW_CHAPTER_INTERVALS)[number]

interface SettingsStore {
  language: AppLanguage
  wallpaper: AppWallpaper
  syncEveryMinutes: SyncInterval
  newChaptersEveryHours: NewChapterInterval
  /** Sync when the app opens, and wait for it before showing the library. */
  syncOnOpen: boolean
  /** Send reading progress when changing chapters and when closing the reader. */
  syncWhileReading: boolean
  /** Look for new chapters when the app opens. */
  newChaptersOnOpen: boolean
  libraryView: LibraryView
  openTo: OpenTo
  /** Offer beta versions too; null until chosen: only when the installed version is a beta. */
  betaUpdates: boolean | null
  setLanguage: (language: AppLanguage) => void
  setWallpaper: (wallpaper: AppWallpaper) => void
  setSyncEveryMinutes: (minutes: SyncInterval) => void
  setNewChaptersEveryHours: (hours: NewChapterInterval) => void
  setSyncOnOpen: (on: boolean) => void
  setSyncWhileReading: (on: boolean) => void
  setNewChaptersOnOpen: (on: boolean) => void
  setLibraryView: (view: LibraryView) => void
  setOpenTo: (openTo: OpenTo) => void
  setBetaUpdates: (on: boolean) => void
}

export const SETTINGS_STORAGE_KEY = 'comic-universe:settings'

/**
 * This device's settings, kept in local storage so they apply before anything loads. How comics
 * are read is not here: the defaults sync with the account (app_state `reading-preferences`).
 */
export const useSettingsStore = create<SettingsStore>()(
  persist(
    (set) => ({
      language: 'auto',
      wallpaper: 'starrySky',
      syncEveryMinutes: 15,
      newChaptersEveryHours: 3,
      syncOnOpen: true,
      syncWhileReading: true,
      newChaptersOnOpen: true,
      libraryView: 'list',
      openTo: 'lastRead',
      betaUpdates: null,
      setLanguage: (language) => set({ language }),
      setWallpaper: (wallpaper) => set({ wallpaper }),
      setSyncEveryMinutes: (syncEveryMinutes) => set({ syncEveryMinutes }),
      setNewChaptersEveryHours: (newChaptersEveryHours) => set({ newChaptersEveryHours }),
      setSyncOnOpen: (syncOnOpen) => set({ syncOnOpen }),
      setSyncWhileReading: (syncWhileReading) => set({ syncWhileReading }),
      setNewChaptersOnOpen: (newChaptersOnOpen) => set({ newChaptersOnOpen }),
      setLibraryView: (libraryView) => set({ libraryView }),
      setOpenTo: (openTo) => set({ openTo }),
      setBetaUpdates: (betaUpdates) => set({ betaUpdates })
    }),
    {
      name: SETTINGS_STORAGE_KEY,
      version: 2,
      // Before version 2 every device saved 5 minutes, the default then; 15 is the shortest now.
      migrate: (saved) => {
        const settings = saved as SettingsStore
        return SYNC_INTERVALS.includes(settings.syncEveryMinutes)
          ? settings
          : { ...settings, syncEveryMinutes: 15 }
      }
    }
  )
)
