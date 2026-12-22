import { create } from 'zustand'

interface AccountSyncStore {
  /** Whether the library and reading progress are syncing now (see services/librarySync). */
  syncing: boolean
  setSyncing: (syncing: boolean) => void
}

export const useAccountSyncStore = create<AccountSyncStore>((set) => ({
  syncing: false,
  setSyncing: (syncing) => set({ syncing })
}))
