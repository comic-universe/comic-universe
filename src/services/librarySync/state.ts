import { dbGet, dbUpsert, type AccountStatus } from 'services'

const STATE_ID = 'account_sync'

/** What this device remembers about syncing its library and progress with one account. */
export interface AccountSyncState extends Record<string, unknown> {
  websiteUserId: string
  /**
   * Comics this device has seen on the account. Only these are removed here when the account
   * drops them; a comic the account never had (refused, or not sent yet) stays.
   */
  knownComicIds: string[]
  /** The progress revision already applied here. */
  progressRevision: number
  /** Whether this device's own progress was queued for this account (its first sync). */
  progressQueued: boolean
  /** The preferences revision already applied here, and whether this device's were queued. */
  preferencesRevision: number
  preferencesQueued: boolean
  /** The account revision at the last full sync, and the local library then. */
  accountRevision: number
  /** When each part of the account had last changed then; null before the first full sync. */
  accountChanged: AccountStatus['changed']
  libraryFingerprint: string
  /** Comics on the account still to add here, retried at every sync. */
  waiting: number
  /**
   * Comics this device got from the account it followed before this one. They aren't sent to
   * this account: they stay here only, as comics from before sync do on a device that switches.
   */
  previousAccountComicIds: string[]
}

const fresh = (websiteUserId: string): AccountSyncState => ({
  websiteUserId,
  knownComicIds: [],
  progressRevision: 0,
  progressQueued: false,
  preferencesRevision: 0,
  preferencesQueued: false,
  accountRevision: -1,
  accountChanged: null,
  libraryFingerprint: '',
  waiting: 0,
  previousAccountComicIds: []
})

/** The state for this account; a device that signs in to another account starts over. */
export async function loadSyncState(websiteUserId: string): Promise<AccountSyncState> {
  const record = await dbGet<AccountSyncState>('app_state', STATE_ID)
  const state = record?.data
  if (state && state.websiteUserId === websiteUserId) return { ...fresh(websiteUserId), ...state }
  return { ...fresh(websiteUserId), previousAccountComicIds: state?.knownComicIds ?? [] }
}

export async function saveSyncState(state: AccountSyncState): Promise<void> {
  await dbUpsert('app_state', state, STATE_ID)
}
