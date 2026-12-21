import { create } from 'zustand'

export type PluginSyncStatus = 'idle' | 'syncing' | 'synced' | 'failed'

interface PluginSyncStore {
  status: PluginSyncStatus
  /** When this device last matched the account, as an ISO date. */
  lastSyncedAt: string | null
  error: string | null
  setStatus: (status: PluginSyncStatus, error?: string | null) => void
  markSynced: () => void
}

/** How the device's plugins stand against the account's (see services/pluginSync). */
export const usePluginSyncStore = create<PluginSyncStore>((set) => ({
  status: 'idle',
  lastSyncedAt: null,
  error: null,
  setStatus: (status, error = null) => set({ status, error }),
  markSynced: () => set({ status: 'synced', lastSyncedAt: new Date().toISOString(), error: null })
}))
