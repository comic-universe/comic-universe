import { dbUpsert, removeAccountPlugin, saveAccountPlugin, type DbRecord } from 'services'
import { currentAccount } from './currentAccount'
import { removeFromDevice } from './removeFromDevice'
import { endpointOf, isSyncable, nameOf, type LocalPluginData } from './syncable'

/**
 * Changes to plugins go to the account first, then to this device: the account is the source of
 * truth, so if it can't be reached nothing changes here either. Plugins that stay on the device
 * (built-in ones, local ones in debug builds) skip the account.
 */

const accountToken = (): string | null => currentAccount()?.token ?? null

/** Before saving a newly confirmed plugin on this device. */
export async function addPluginToAccount(
  id: string,
  endpoint: string,
  name?: string
): Promise<void> {
  const token = accountToken()
  if (!token || !isSyncable(id, { endpoint })) return
  await saveAccountPlugin(token, endpoint, true, name)
}

/** Removes the plugin and the comics that depend on it; returns the removed comics' ids. */
export async function removePlugin(record: DbRecord<LocalPluginData>): Promise<string[]> {
  const token = accountToken()
  if (token && isSyncable(record.id, record.data)) {
    // The account's id comes from the address: older installs may have another id here.
    const address = endpointOf(record.data)
    await removeAccountPlugin(token, `plugin:${address.replace(/^https:\/\//, '')}`)
  }
  return removeFromDevice(record)
}

export async function setPluginEnabled(
  record: DbRecord<LocalPluginData>,
  enabled: boolean
): Promise<void> {
  const token = accountToken()
  if (token && isSyncable(record.id, record.data)) {
    await saveAccountPlugin(token, endpointOf(record.data), enabled, nameOf(record.data))
  }
  await dbUpsert('plugins', { ...record.data, enabled }, record.id)
}
