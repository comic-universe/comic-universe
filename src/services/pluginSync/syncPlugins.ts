import {
  WebsiteRequestError,
  dbDelete,
  dbGet,
  dbList,
  dbUpsert,
  inspectPlugin,
  listAccountPlugins,
  nameAccountPlugin,
  saveAccountPlugin,
  type AccountPlugin,
  type AccountStatus,
  type DbRecord
} from 'services'
import { buildPluginRecord } from 'services/deepLink'
import { usePluginSyncStore } from 'stores'
import { currentAccount } from './currentAccount'
import { movePluginHere } from './movePlugin'
import { withPluginLock } from './pluginLock'
import { removeFromDevice } from './removeFromDevice'
import {
  BUILT_IN_PLUGIN_IDS,
  accountPluginId,
  endpointOf,
  isSyncable,
  nameOf,
  normalizeAddress,
  type LocalPluginData
} from './syncable'

const STATE_TABLE = 'app_state'
const SYNC_STATE_ID = 'plugin_sync'

interface SyncState extends Record<string, unknown> {
  /** The account this device last followed. */
  websiteUserId: string
  firstSyncedAt: string
  /** When the account's plugins had last changed, when this device last followed them. */
  accountChangedAt?: string | null
}

export interface PluginSyncResult {
  added: string[]
  removed: string[]
  /** Ids of the comics removed with the removed plugins. */
  comicsRemoved: string[]
  changed: number
}

/**
 * Finds the plugin on this device that an account plugin is: by its permanent id or, for one the
 * account doesn't know by that id yet, by its address.
 */
function localFinder(local: Array<DbRecord<LocalPluginData>>) {
  const byAccountId = new Map(
    local.map((record) => [accountPluginId(record.id, record.data) ?? record.id, record])
  )
  const byEndpoint = new Map(local.map((record) => [endpointOf(record.data), record]))
  return (plugin: AccountPlugin) =>
    byAccountId.get(plugin.id) ?? byEndpoint.get(normalizeAddress(plugin.address))
}

const hostOf = (address: string) => {
  try {
    return new URL(address).host
  } catch {
    return address
  }
}

/**
 * The first time a device syncs (it may have plugins from before sync existed), its plugins go to
 * the account instead of being replaced, so nobody loses what they had. Only once: a device that
 * already followed another account just follows the new one.
 */
async function uploadDevicePluginsOnce(
  token: string,
  websiteUserId: string,
  local: Array<DbRecord<LocalPluginData>>,
  account: AccountPlugin[]
): Promise<AccountPlugin[]> {
  const state = await dbGet<SyncState>(STATE_TABLE, SYNC_STATE_ID)
  if (state?.data.websiteUserId === websiteUserId) return account

  if (!state) {
    const find = localFinder(local)
    const onAccount = new Set(account.map((plugin) => find(plugin)?.id))
    for (const record of local) {
      if (!isSyncable(record.id, record.data) || onAccount.has(record.id)) continue
      try {
        account.push(
          await saveAccountPlugin(
            token,
            endpointOf(record.data),
            record.data.enabled !== false,
            nameOf(record.data)
          )
        )
      } catch (error) {
        // An address the account refuses stays on this device only; anything else stops the sync.
        if (!(error instanceof WebsiteRequestError && [403, 409, 422].includes(error.status))) throw error
      }
    }
  }

  await dbUpsert<SyncState>(
    STATE_TABLE,
    { websiteUserId, firstSyncedAt: new Date().toISOString() },
    SYNC_STATE_ID
  )
  return account
}

/** Looks an account plugin up through Rust (which checks the address) and saves it here. */
async function installFromAccount(
  plugin: AccountPlugin,
  takenTags: Map<string, string>
): Promise<string | null> {
  try {
    const preview = await inspectPlugin(plugin.address)
    if (preview.builtIn) return null
    // Under the account's id, not the address's: the plugin may have moved since it was added.
    const built = buildPluginRecord(preview, plugin.enabled)
    const record = { ...built, id: plugin.id, data: { ...built.data, accountId: plugin.id } }
    const tag = record.description.tag
    if (tag && takenTags.has(tag) && takenTags.get(tag) !== record.id) return null
    await dbUpsert('plugins', record.data, record.id)
    if (tag) takenTags.set(tag, record.id)
    return record.description.name
  } catch {
    // The plugin's site didn't answer: keep a placeholder, looked up again at the next sync.
    const host = hostOf(plugin.address)
    await dbUpsert<LocalPluginData>(
      'plugins',
      {
        name: host,
        tag: null,
        endpoint: plugin.address,
        enabled: plugin.enabled,
        capabilities: [],
        contentTypes: ['comic'],
        metadataPending: true,
        accountId: plugin.id,
        installedAt: new Date().toISOString()
      },
      plugin.id
    )
    return host
  }
}

/** Plugins whose name was sent since the app opened, so an unusable one isn't sent again. */
const namesSent = new Set<string>()

/**
 * Sends the names the account doesn't have yet (plugins added before 3.0.0-beta.9). They are only
 * for the website's account page, so failing never fails the sync.
 */
async function sendMissingNames(
  token: string,
  account: AccountPlugin[],
  find: (plugin: AccountPlugin) => DbRecord<LocalPluginData> | undefined
): Promise<void> {
  for (const plugin of account) {
    const record = find(plugin)
    const name = record && isSyncable(record.id, record.data) ? nameOf(record.data) : undefined
    if (plugin.name !== null || !name || namesSent.has(plugin.id)) continue
    try {
      await nameAccountPlugin(token, plugin.id, name)
      namesSent.add(plugin.id)
    } catch {
      return // tried again at the next sync
    }
  }
}

/** The account whose list was read since the app opened: once each time, whatever the marks say. */
let readFor: string | null = null

/** Whether this device already follows the account's plugins as they are now. */
async function upToDate(websiteUserId: string, status: AccountStatus | null): Promise<boolean> {
  if (!status?.changed || readFor !== websiteUserId) return false
  const state = await dbGet<SyncState>(STATE_TABLE, SYNC_STATE_ID)
  if (
    state?.data.websiteUserId !== websiteUserId ||
    state.data.accountChangedAt !== status.changed.plugins
  ) {
    return false
  }
  // A plugin whose site (or new address) didn't answer is looked up again at every sync.
  const local = await dbList<LocalPluginData>('plugins', 1000)
  return !local.some((record) => record.data.metadataPending || record.data.movePending)
}

async function runSync(
  force: boolean,
  status: AccountStatus | null
): Promise<PluginSyncResult | null> {
  const signedIn = currentAccount()
  if (!signedIn?.token || !signedIn.websiteUserId) return null
  const { token, websiteUserId } = signedIn

  if (!force && (await upToDate(websiteUserId, status))) {
    return { added: [], removed: [], comicsRemoved: [], changed: 0 }
  }

  // Nothing on the device changes unless the account's list was read.
  let account = await listAccountPlugins(token)
  const local = await dbList<LocalPluginData>('plugins', 1000)
  account = await uploadDevicePluginsOnce(token, websiteUserId, local, account)

  const result: PluginSyncResult = { added: [], removed: [], comicsRemoved: [], changed: 0 }
  const find = localFinder(local)
  const takenTags = new Map(
    local
      .filter((record) => record.data.tag)
      .map((record) => [String(record.data.tag), record.id])
  )
  const onAccount = new Set<string>()

  for (const plugin of account) {
    const existing = find(plugin)
    if (!existing) {
      const name = await installFromAccount(plugin, takenTags)
      if (name) result.added.push(name)
      continue
    }
    onAccount.add(existing.id)
    if (BUILT_IN_PLUGIN_IDS.has(existing.id)) continue
    if (existing.data.metadataPending) {
      await dbDelete('plugins', existing.id)
      await installFromAccount(plugin, takenTags)
      result.changed += 1
      continue
    }
    let data = existing.data
    if ((data.enabled !== false) !== plugin.enabled) {
      data = { ...data, enabled: plugin.enabled }
      await dbUpsert('plugins', data, existing.id)
      result.changed += 1
    }
    if (endpointOf(data) !== normalizeAddress(plugin.address)) {
      // Moved on the account, by another device that checked it.
      try {
        await movePluginHere(existing.id, plugin.address)
        result.changed += 1
      } catch (error) {
        console.warn('[plugin-sync] not moved yet:', existing.id, error)
        if (!data.movePending) await dbUpsert('plugins', { ...data, movePending: true }, existing.id)
      }
    } else if (data.movePending) {
      await dbUpsert('plugins', { ...data, movePending: undefined }, existing.id)
    }
  }

  for (const record of local) {
    if (isSyncable(record.id, record.data) && !onAccount.has(record.id)) {
      // Removed on the account (on another device, where the user was warned): its comics go too.
      result.comicsRemoved.push(...(await removeFromDevice(record)))
      result.removed.push(record.data.name || record.id)
    }
  }

  await sendMissingNames(token, account, find)
  if (status?.changed) {
    const state = await dbGet<SyncState>(STATE_TABLE, SYNC_STATE_ID)
    if (state?.data.websiteUserId === websiteUserId) {
      // The mark was read before the list, so a change made meanwhile is picked up next time.
      await dbUpsert<SyncState>(
        STATE_TABLE,
        { ...state.data, accountChangedAt: status.changed.plugins },
        SYNC_STATE_ID
      )
    }
  }
  readFor = websiteUserId
  return result
}

let running: Promise<PluginSyncResult | null> | null = null

/**
 * Makes this device's plugins match the account's. One sync at a time; a call while one runs
 * gets that one's result, unless it is forced: the running one may have read an older list.
 */
export async function syncPlugins({
  force = false,
  status = null
}: { force?: boolean; status?: AccountStatus | null } = {}): Promise<PluginSyncResult | null> {
  if (force) while (running) await running.catch(() => null)
  if (running) return running
  const { setStatus, markSynced } = usePluginSyncStore.getState()
  setStatus('syncing')
  running = withPluginLock(() => runSync(force, status))
    .then((result) => {
      if (result) markSynced()
      else setStatus('idle')
      return result
    })
    .catch((error: unknown) => {
      setStatus('failed', error instanceof Error ? error.message : String(error))
      throw error
    })
    .finally(() => {
      running = null
    })
  return running
}
