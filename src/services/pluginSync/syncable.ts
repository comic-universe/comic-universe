import { normalizeBaseUrl } from 'services/deepLink'

/** Come with the app (restored at startup): never on the account, never removed by sync. */
export const BUILT_IN_PLUGIN_IDS = new Set(['plugin:anilist'])

export interface LocalPluginData {
  name?: string
  tag?: string | null
  endpoint?: string
  url?: string
  enabled?: boolean
  /** Saved from the account while its site didn't answer: looked up again at the next sync. */
  metadataPending?: boolean
  /** The account's permanent id for it, once known. Never the address: that can change. */
  accountId?: string
  /** It moved on the account and the new address didn't answer yet: tried again at the next sync. */
  movePending?: boolean
  [key: string]: unknown
}

/** The plugin's address as the account stores it: scheme and host lowercase, the path as is. */
export const normalizeAddress = (address: string): string =>
  normalizeBaseUrl(address.trim()).replace(/^[a-z]+:\/\/[^/]+/i, (origin) => origin.toLowerCase())

export const endpointOf = (data: LocalPluginData): string =>
  normalizeAddress(String(data.endpoint ?? data.url ?? ''))

/** The plugin's own name, or nothing while only a placeholder is known. */
export const nameOf = (data: LocalPluginData): string | undefined =>
  data.metadataPending ? undefined : data.name?.trim() || undefined

/**
 * Whether a plugin on this device belongs on the account. Built-in plugins don't, and neither do
 * local `http` ones (only debug builds accept them, for plugin authors): they stay on the device.
 */
export const isSyncable = (id: string, data: LocalPluginData): boolean =>
  !BUILT_IN_PLUGIN_IDS.has(id) && endpointOf(data).startsWith('https://')

/**
 * The plugin's id on the account: built-in plugins keep theirs, others get one from the address
 * they were first added by (`plugin:host/path`), as the website makes it, and keep it when they
 * move. Null for plugins that stay on the device.
 */
export const accountPluginId = (id: string, data: LocalPluginData): string | null => {
  if (BUILT_IN_PLUGIN_IDS.has(id)) return id
  if (!isSyncable(id, data)) return null
  return data.accountId || `plugin:${endpointOf(data).replace(/^https:\/\//, '')}`
}
