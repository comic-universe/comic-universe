import { dbList, getAccountRevision, listLibraryComics } from 'services'
import { currentAccount } from 'services/pluginSync/currentAccount'
import { useAccountSyncStore } from 'stores'
import {
  listInstalledPlugins,
  type PluginRecordData
} from 'windows/SearchContentWindow/pluginApi'
import { libraryFingerprint, syncLibrary, type LibrarySyncResult } from './syncLibrary'
import { receivePreferences, sendPreferences } from './syncPreferences'
import { receiveProgress, sendProgress } from './syncProgress'
import { loadSyncState, saveSyncState } from './state'

export interface AccountSyncResult {
  library: LibrarySyncResult | null
  /** Readings sent to the account. */
  sent: number
  /** Comics whose progress changed here. */
  progressComics: string[]
  /** Preference scopes (comic ids, or `search`) that changed here. */
  preferenceScopes: string[]
  /** False when readings or preferences are left for the next sync. */
  caughtUp: boolean
}

let running: Promise<AccountSyncResult | null> | null = null

async function runSync(force: boolean): Promise<AccountSyncResult | null> {
  const account = currentAccount()
  if (!account) return null
  const { token, websiteUserId } = account
  const state = await loadSyncState(websiteUserId)
  const result: AccountSyncResult = {
    library: null,
    sent: 0,
    progressComics: [],
    preferenceScopes: [],
    caughtUp: true
  }

  // Readings and preferences go first: they're small, and the device may be closing.
  result.sent = await sendProgress(token, state)
  // A device that synced before preferences did (3.0.0-beta.6) has its revision already: the
  // first preference sync fetches them whatever the revision says.
  const firstPreferences = !state.preferencesQueued
  await sendPreferences(token, state)
  await saveSyncState(state)

  // The revision is read before anything else from the account: a change made while this sync
  // runs is newer than it, so the next sync picks that change up.
  const revision = await getAccountRevision(token)
  const fingerprint = libraryFingerprint(await listLibraryComics())
  // A sync asked for by hand goes through everything, as if the account had changed.
  const accountChanged = force || revision !== state.accountRevision
  if (accountChanged || fingerprint !== state.libraryFingerprint || state.waiting > 0) {
    const plugins = listInstalledPlugins(await dbList<PluginRecordData>('plugins', 1000))
    result.library = await syncLibrary(token, state, plugins, {
      localChanged: fingerprint !== state.libraryFingerprint,
      accountAdvanced: revision > state.accountRevision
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
  if (accountChanged || firstPreferences) {
    const preferences = await receivePreferences(token, state)
    result.preferenceScopes = preferences.scopes
    caughtUp = caughtUp && preferences.complete
  }
  // Readings still to fetch keep the revision behind, so the next sync goes on with them.
  if (caughtUp) state.accountRevision = revision
  result.caughtUp = caughtUp
  await saveSyncState(state)
  return result
}

/**
 * Makes this device's library and reading progress follow the account's (run after the plugins,
 * whose comics need them). One sync at a time; a call while one runs gets that one's result,
 * unless it is forced: the running one may have read the account before the latest change.
 */
export async function syncAccount({ force = false } = {}): Promise<AccountSyncResult | null> {
  if (force) while (running) await running.catch(() => null)
  if (!running) {
    const { setSyncing } = useAccountSyncStore.getState()
    setSyncing(true)
    running = runSync(force).finally(() => {
      running = null
      setSyncing(false)
    })
  }
  return running
}

/** Sends only what waits here (readings, preferences): for when the app is about to be hidden. */
export async function flushProgress(): Promise<number> {
  const account = currentAccount()
  if (!account) return 0
  const state = await loadSyncState(account.websiteUserId)
  // Before the first full sync with this account, that sync sends everything; and this doesn't
  // save the state, so it can't undo what a sync running now saves.
  if (!state.progressQueued || !state.preferencesQueued) return 0
  await sendPreferences(account.token, state)
  return sendProgress(account.token, state)
}
