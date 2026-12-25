import { create } from 'zustand'

interface AccountSyncStore {
  /** Whether the library and reading progress are syncing now (see services/librarySync). */
  syncing: boolean
  setSyncing: (syncing: boolean) => void
  /**
   * The saved session whose start-up check answered: the website accepted it, or couldn't be
   * reached. Sync waits for it, so an expired session is renewed (or the user signs in again)
   * before anything is sent with it.
   */
  checkedToken: string | null
  setCheckedToken: (token: string | null) => void
  /** When a sync last reached the account in full, this session (for Settings). */
  lastSyncedAt: string | null
  /** The account whose first sync since the app opened (or signed in) ended, well or not. */
  openedFor: string | null
  setOpenedFor: (websiteUserId: string | null) => void
  /** The account the user didn't wait for: its first sync goes on in the background. */
  skippedFor: string | null
  setSkippedFor: (websiteUserId: string | null) => void
  /** Comics the first sync brought to this device so far. */
  comicsBrought: number
  setComicsBrought: (count: number) => void
  setLastSyncedAt: (at: string) => void
  /** The oldest app version the website still works with, from the last sync check. */
  minimumAppVersion: string | null
  setMinimumAppVersion: (version: string | null) => void
}

export const useAccountSyncStore = create<AccountSyncStore>((set) => ({
  syncing: false,
  setSyncing: (syncing) => set({ syncing }),
  checkedToken: null,
  setCheckedToken: (checkedToken) => set({ checkedToken }),
  lastSyncedAt: null,
  openedFor: null,
  setOpenedFor: (openedFor) => set({ openedFor }),
  skippedFor: null,
  setSkippedFor: (skippedFor) => set({ skippedFor }),
  comicsBrought: 0,
  setComicsBrought: (comicsBrought) => set({ comicsBrought }),
  setLastSyncedAt: (lastSyncedAt) => set({ lastSyncedAt }),
  minimumAppVersion: null,
  setMinimumAppVersion: (minimumAppVersion) => set({ minimumAppVersion })
}))
