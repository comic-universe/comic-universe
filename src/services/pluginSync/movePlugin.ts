import {
  WebsiteRequestError,
  checkPluginMove,
  dbGet,
  dbList,
  dbUpsert,
  moveAccountPlugin,
  movePluginOnDevice,
  saveAccountPlugin,
  type DbRecord
} from 'services'
import { describePlugin } from 'services/deepLink'
import { currentAccount } from './currentAccount'
import { withPluginLock } from './pluginLock'
import { accountPluginId, endpointOf, isSyncable, nameOf, type LocalPluginData } from './syncable'

/**
 * Points a plugin on this device to its new address and refreshes what it says about itself. Its
 * id stays, and with it its comics, downloads and settings. Rust does it, and refuses an address
 * whose plugin has another tag.
 */
export async function movePluginHere(id: string, address: string): Promise<string> {
  const preview = await movePluginOnDevice(id, address)
  const moved = await dbGet<LocalPluginData>('plugins', id)
  const { tag: _tag, ...description } = describePlugin(preview)
  if (moved) {
    await dbUpsert<LocalPluginData>(
      'plugins',
      {
        ...moved.data,
        ...description,
        contentTypes: description.contentTypes.length > 0 ? description.contentTypes : ['comic']
      },
      id
    )
  }
  return description.name
}

/** Moves a plugin on the account, so every device follows, then here. Returns its name. */
export function movePlugin(record: DbRecord<LocalPluginData>, address: string): Promise<string> {
  return withPluginLock(async () => {
    const token = currentAccount()?.token
    if (!token) throw new WebsiteRequestError('Not signed in', 0)
    const accountId = accountPluginId(record.id, record.data)
    if (accountId) await moveAccountPlugin(token, accountId, address)
    else if (isSyncable(record.id, { endpoint: address })) {
      // A local plugin (debug builds) that went online: new to the account.
      await saveAccountPlugin(token, address, record.data.enabled !== false, nameOf(record.data))
    }
    return movePluginHere(record.id, address)
  })
}

/** Plugins asked since the app opened: once each at their address, whether they answer or not. */
const asked = new Set<string>()

/**
 * Asks each plugin whether it moved (its old and new addresses both have to say so: Rust checks)
 * and follows the ones that did. Returns their names. A plugin that doesn't answer is left alone.
 */
export async function followMovedPlugins(): Promise<string[]> {
  const records = await dbList<LocalPluginData>('plugins', 1000)
  const names = await Promise.all(
    records.map(async (record) => {
      const key = `${record.id} ${endpointOf(record.data)}`
      if (!isSyncable(record.id, record.data) || record.data.metadataPending || asked.has(key)) return null
      asked.add(key)
      try {
        const { movedTo } = await checkPluginMove(record.id)
        return movedTo ? await movePlugin(record, movedTo) : null
      } catch (error) {
        console.warn('[plugins] move not checked:', record.id, error)
        return null
      }
    })
  )
  return names.filter((name): name is string => name !== null)
}
