import { dbList, getAccountRevision, listLibraryComics } from 'services'
import { currentAccount } from 'services/pluginSync/currentAccount'
import { useAccountSyncStore } from 'stores'
import {
  listInstalledPlugins,
  type PluginRecordData
} from 'windows/SearchContentWindow/pluginApi'
import { libraryFingerprint, syncLibrary, type LibrarySyncResult } from './syncLibrary'
import { receiveProgress, sendProgress } from './syncProgress'
import { loadSyncState, saveSyncState } from './state'

export interface AccountSyncResult {
  library: LibrarySyncResult | null
  /** Readings sent to the account. */
  sent: number
  /** Comics whose progress changed here. */
  progressComics: string[]
}

let running: Promise<AccountSyncResult | null> | null = null

async function runSync(): Promise<AccountSyncResult | null> {
  const account = currentAccount()
  if (!account) return null
  const { token, websiteUserId } = account
  const state = await loadSyncState(websiteUserId)
  const result: AccountSyncResult = { library: null, sent: 0, progressComics: [] }

  // Readings go first: they're small, and the device may be closing.
  result.sent = await sendProgress(token, state)
  await saveSyncState(state)

  // The revision is read before anything else from the account: a change made while this sync
  // runs is newer than it, so the next sync picks that change up.
  const revision = await getAccountRevision(token)
  const fingerprint = libraryFingerprint(await listLibraryComics())
  const accountChanged = revision !== state.accountRevision
  if (accountChanged || fingerprint !== state.libraryFingerprint || state.waiting > 0) {
    const plugins = listInstalledPlugins(await dbList<PluginRecordData>('plugins', 1000))
    result.library = await syncLibrary(token, state, plugins, {
      localChanged: fingerprint !== state.libraryFingerprint
    })
    state.waiting = result.library.waiting
    state.libraryFingerprint = libraryFingerprint(await listLibraryComics())
  }
  let caughtUp = true
  if (accountChanged) {
    const received = await receiveProgress(token, state)
    result.progressComics = received.comics
    caughtUp = received.complete
  }
  // Readings still to fetch keep the revision behind, so the next sync goes on with them.
  if (caughtUp) state.accountRevision = revision
  await saveSyncState(state)
  return result
}

/**
 * Makes this device's library and reading progress follow the account's (run after the plugins,
 * whose comics need them). One sync at a time; a call while one runs gets that one's result.
 */
export function syncAccount(): Promise<AccountSyncResult | null> {
  if (!running) {
    const { setSyncing } = useAccountSyncStore.getState()
    setSyncing(true)
    running = runSync().finally(() => {
      running = null
      setSyncing(false)
    })
  }
  return running
}

/** Sends only the readings waiting here: for when the app is about to be hidden or closed. */
export async function flushProgress(): Promise<number> {
  const account = currentAccount()
  if (!account) return 0
  const state = await loadSyncState(account.websiteUserId)
  // Before the first full sync with this account, that sync sends everything; and this doesn't
  // save the state, so it can't undo what a sync running now saves.
  if (!state.progressQueued) return 0
  return sendProgress(account.token, state)
}
