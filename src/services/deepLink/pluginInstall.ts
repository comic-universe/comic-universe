import { dbGet, dbUpsert, normalizePluginFeatures, type PluginPreview } from 'services'
import type { PluginSourceMetadata } from './types'
import { normalizePluginTag, SUPPORTED_DEEP_LINK_PROTOCOLS } from './utils'

/** What the app keeps of a link's settings: one header-safe value (Rust checks it again). */
export const MAX_PLUGIN_CONFIG_CHARS = 4096
export const isValidPluginConfig = (value: string): boolean =>
  value.length > 0 && value.length <= MAX_PLUGIN_CONFIG_CHARS && /^[\x21-\x7e]+$/.test(value)

/**
 * `comic-universe://plugin/install?url=…[&config=…]`: the plugin's address and, from its setup
 * page, the user's settings for it. Everything else a link carries (name, tag, metadata
 * address) is ignored: the plugin describes itself, through the app. Apps before 3.1 read only
 * `url`, so such a link still installs the plugin there, without settings.
 */
export const parsePluginInstallLink = (raw: string): { address: string; config?: string } | null => {
  const address = parsePluginInstallDeepLink(raw)
  if (!address) return null
  const config = new URL(raw).searchParams.get('config')?.trim()
  return config ? { address, config } : { address }
}

export const parsePluginInstallDeepLink = (raw: string): string | null => {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return null
  }
  if (!SUPPORTED_DEEP_LINK_PROTOCOLS.has(url.protocol)) return null
  if (url.hostname.toLowerCase() !== 'plugin') return null
  if (url.pathname.replace(/^\/+/, '').toLowerCase() !== 'install') return null
  return url.searchParams.get('url')?.trim() || null
}

const text = (value: unknown, max: number): string | undefined =>
  typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : undefined

const textList = (value: unknown, maxItems: number, maxLength: number): string[] =>
  Array.isArray(value)
    ? value
        .map((entry) => text(entry, maxLength))
        .filter((entry): entry is string => Boolean(entry))
        .slice(0, maxItems)
    : []

const capabilitiesOf = (value: unknown): Array<'metadata' | 'content'> => {
  if (Array.isArray(value)) {
    const allowed = value.filter(
      (entry): entry is 'metadata' | 'content' => entry === 'metadata' || entry === 'content'
    )
    if (allowed.length > 0) return Array.from(new Set(allowed))
  }
  if (value && typeof value === 'object') {
    const flags = value as { metadata?: unknown; content?: unknown }
    return [
      ...(flags.metadata !== false ? (['metadata'] as const) : []),
      ...(flags.content !== false ? (['content'] as const) : [])
    ]
  }
  return ['metadata', 'content']
}

const sourcesOf = (value: unknown): PluginSourceMetadata[] =>
  Array.isArray(value)
    ? value
        .map((entry) => (entry && typeof entry === 'object' ? (entry as Record<string, unknown>) : {}))
        .map((entry) => ({
          id: text(entry.id, 80) ?? '',
          name: text(entry.name, 80) ?? '',
          languageCodes: textList(entry.languageCodes, 50, 20),
          isDefault: entry.isDefault === true
        }))
        .filter((entry) => entry.id && entry.name)
        .slice(0, 50)
    : []

/** The setup page, only on the plugin's own site (Rust checks it again before opening it). */
const setupOf = (value: unknown, endpoint: string): { url: string; required: boolean } | null => {
  if (!value || typeof value !== 'object') return null
  const record = value as { url?: unknown; required?: unknown }
  const raw = text(record.url, 500)
  if (!raw) return null
  try {
    const page = new URL(raw)
    const plugin = new URL(endpoint)
    if (page.protocol !== plugin.protocol || page.host !== plugin.host || page.username || page.password) return null
    return { url: page.toString(), required: record.required === true }
  } catch {
    return null
  }
}

/** The plugin as it will be saved, built only from known, size-limited fields. */
export const describePlugin = (preview: PluginPreview) => {
  const metadata = preview.metadata
  const tag = normalizePluginTag(text(metadata.tag, 60))
  return {
    name: text(metadata.name, 80) || tag || new URL(preview.endpoint).hostname,
    tag: tag ?? null,
    version: text(metadata.version, 40) ?? null,
    contentTypes: textList(metadata.contentTypes, 10, 20),
    languageCodes: textList(metadata.languageCodes, 50, 20),
    capabilities: capabilitiesOf(metadata.capabilities),
    features: normalizePluginFeatures(metadata.features),
    sources: sourcesOf(metadata.sources),
    setup: setupOf(metadata.setup, preview.endpoint)
  }
}

export type PluginDescription = ReturnType<typeof describePlugin>

/** The record saved for a plugin. The id and address come from the app, not the plugin. */
export const buildPluginRecord = (preview: PluginPreview, enabled: boolean) => {
  const description = describePlugin(preview)
  return {
    id: preview.installedId ?? preview.id,
    description,
    data: {
      ...description,
      contentTypes: description.contentTypes.length > 0 ? description.contentTypes : ['comic'],
      endpoint: preview.endpoint,
      enabled,
      installedAt: new Date().toISOString()
    }
  }
}

/** Saves a plugin on this device (after the user confirmed it, or because the account has it). */
export const savePlugin = async (preview: PluginPreview, enabled = true): Promise<PluginDescription> => {
  if (preview.builtIn) throw new Error('This plugin comes with the app')
  const record = buildPluginRecord(preview, enabled)
  // The account's id for it stays, whatever its address is now.
  const accountId = (await dbGet<{ accountId?: string }>('plugins', record.id))?.data.accountId
  await dbUpsert('plugins', accountId ? { ...record.data, accountId } : record.data, record.id)
  return record.description
}
