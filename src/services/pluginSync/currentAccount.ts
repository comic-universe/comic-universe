import { useAppStore, type AccountSession } from 'stores'

/** The signed-in account on this device, or null when signed out. */
export const currentAccount = (): AccountSession | null => useAppStore.getState().account ?? null
