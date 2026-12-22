import {
  acknowledgePreferences,
  applyRemotePreferences,
  listAccountPreferences,
  pendingPreferences,
  queueAllPreferences,
  saveAccountPreferences,
  type AccountPreference,
  type PreferenceChange
} from 'services'
import type { AccountSyncState } from './state'

/** The website takes up to 200 preferences per request. */
const SEND_BATCH = 200
const MAX_PAGES = 20

const comicId = /^comic:[A-Za-z0-9_.:~-]+$/
/** As the website checks them (src/lib/accountSync/preferences.ts there). */
const languageMode = /^(__auto__|[a-z0-9]{1,12}(-[a-z0-9]{1,12}){0,3})$/
const pluginId = /^plugin:[a-z0-9.-]+(:[0-9]{1,5})?(\/[A-Za-z0-9/_.~-]*)?$/

/**
 * The settings the account keeps for a scope, or null for a scope it doesn't keep. Anything else
 * is left out here, since the website refuses a whole request over one bad entry.
 */
export function accountSettingsOf(change: PreferenceChange): Record<string, unknown> | null {
  const data = change.data ?? {}
  if (change.scope === 'search') {
    const ids = Array.isArray(data.disabledPluginIds) ? data.disabledPluginIds : []
    return {
      disabledPluginIds: ids
        .filter((id): id is string => typeof id === 'string' && id.length <= 320 && pluginId.test(id))
        .slice(0, 100)
    }
  }
  const reading = change.scope === 'reading'
  if (!reading && (!comicId.test(change.scope) || change.scope.length > 300)) return null
  const settings: Record<string, unknown> = {}
  if (data.readingMode === 'horizontal' || data.readingMode === 'vertical') {
    settings.readingMode = data.readingMode
  }
  if (data.readingDirection === 'ltr' || data.readingDirection === 'rtl') {
    settings.readingDirection = data.readingDirection
  }
  if (typeof data.doublePageSpread === 'boolean') settings.doublePageSpread = data.doublePageSpread
  if (reading) return settings
  if (
    typeof data.chapterLanguageMode === 'string' &&
    data.chapterLanguageMode.length <= 40 &&
    languageMode.test(data.chapterLanguageMode)
  ) {
    settings.chapterLanguageMode = data.chapterLanguageMode
  }
  return settings
}

/** Sends this device's preference changes waiting for the account. Returns how many went. */
export async function sendPreferences(token: string, state: AccountSyncState): Promise<number> {
  if (!state.preferencesQueued) {
    // The first sync with this account: everything set here goes; the latest change wins.
    await queueAllPreferences()
    state.preferencesQueued = true
  }
  const queued = await pendingPreferences()
  const ready: Array<{ change: PreferenceChange; entry: AccountPreference }> = []
  const unsendable: PreferenceChange[] = []
  for (const change of queued) {
    const data = accountSettingsOf(change)
    if (data) ready.push({ change, entry: { scope: change.scope, data, changedAt: change.changedAt } })
    else unsendable.push(change)
  }
  if (unsendable.length) await acknowledgePreferences(unsendable)
  for (let start = 0; start < ready.length; start += SEND_BATCH) {
    const batch = ready.slice(start, start + SEND_BATCH)
    await saveAccountPreferences(
      token,
      batch.map(({ entry }) => entry)
    )
    await acknowledgePreferences(batch.map(({ change }) => change))
  }
  return ready.length
}

/**
 * Applies preferences that changed on the account. Returns the scopes that changed here, and
 * whether every change came (or more wait for the next sync).
 */
export async function receivePreferences(
  token: string,
  state: AccountSyncState
): Promise<{ scopes: string[]; complete: boolean }> {
  const scopes = new Set<string>()
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const { preferences, revision, more } = await listAccountPreferences(
      token,
      state.preferencesRevision
    )
    if (preferences.length) {
      const changes = preferences.map(({ scope, data, changedAt }) => ({ scope, data, changedAt }))
      for (const scope of await applyRemotePreferences(changes)) scopes.add(scope)
    }
    state.preferencesRevision = revision
    if (!more) return { scopes: [...scopes], complete: true }
  }
  return { scopes: [...scopes], complete: false }
}
