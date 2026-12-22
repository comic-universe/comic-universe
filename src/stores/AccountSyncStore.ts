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
}

export const useAccountSyncStore = create<AccountSyncStore>((set) => ({
  syncing: false,
  setSyncing: (syncing) => set({ syncing }),
  checkedToken: null,
  setCheckedToken: (checkedToken) => set({ checkedToken })
}))
