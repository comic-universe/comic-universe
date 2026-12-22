import { removeAccountComic } from 'services'
import { currentAccount } from 'services/pluginSync/currentAccount'
import { loadSyncState, saveSyncState } from './state'

/**
 * Takes a comic off the account before it leaves this device: otherwise the next sync (here or on
 * another device) would bring it back. When the account can't be reached this throws, and the
 * comic stays. Signed out, or a comic the account never had, it only needs removing here.
 */
export async function removeComicFromAccount(comicId: string): Promise<void> {
  const account = currentAccount()
  if (!account) return
  const state = await loadSyncState(account.websiteUserId)
  await removeAccountComic(account.token, comicId)
  if (state.knownComicIds.includes(comicId)) {
    state.knownComicIds = state.knownComicIds.filter((id) => id !== comicId)
    await saveSyncState(state)
  }
}
