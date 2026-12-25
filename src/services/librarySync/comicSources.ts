import type { AccountComicSource, ComicMetadata } from 'services'
import type { InstalledPlugin } from 'windows/SearchContentWindow/pluginApi'
import { accountPluginId } from 'services/pluginSync'

/** Looks up installed plugins by id, account id or tag, as comics name them. */
export class PluginDirectory {
  private readonly byKey = new Map<string, InstalledPlugin>()
  private readonly accountIds = new Map<string, string>()

  constructor(plugins: InstalledPlugin[]) {
    for (const plugin of plugins) {
      const accountId = accountPluginId(plugin.id, {
        endpoint: plugin.endpoint,
        accountId: plugin.accountId
      })
      if (accountId) {
        this.accountIds.set(plugin.id, accountId)
        this.byKey.set(accountId, plugin)
      }
      this.byKey.set(plugin.id, plugin)
      if (plugin.tag) this.byKey.set(`tag:${plugin.tag.toLowerCase()}`, plugin)
    }
  }

  find(id?: string | null, tag?: string | null): InstalledPlugin | undefined {
    return (
      (id ? this.byKey.get(id.trim()) : undefined) ??
      (tag ? this.byKey.get(`tag:${tag.trim().toLowerCase()}`) : undefined)
    )
  }

  /** The plugin's id on the account, or undefined for plugins that stay on this device. */
  accountIdOf(plugin: InstalledPlugin): string | undefined {
    return this.accountIds.get(plugin.id)
  }
}

const ownPlugin = (sourceData: unknown): { id?: string; tag?: string } => {
  if (!sourceData || typeof sourceData !== 'object') return {}
  const data = sourceData as Record<string, unknown>
  return {
    id: typeof data.pluginId === 'string' ? data.pluginId : undefined,
    tag: typeof data.pluginTag === 'string' ? data.pluginTag : undefined
  }
}

/**
 * Where a comic comes from, as the account keeps it: the plugin that gives its details, then
 * every plugin its chapters come from (the details plugin too, when it gives chapters), with the
 * comic's id on that plugin's site when the library has it. Null when the comic can't go to the
 * account: no plugin for its details, or a plugin that stays on this device.
 */
export function accountSourcesOf(
  comic: ComicMetadata,
  plugins: PluginDirectory
): AccountComicSource[] | null {
  const [detailsSource, ...linked] = comic.sources ?? []
  const detailsSiteId = detailsSource?.sourceSiteId?.trim()
  if (!detailsSource || !detailsSiteId) return null
  const detailsPlugin = plugins.find(detailsSource.pluginId, detailsSource.pluginTag)
  const detailsId = detailsPlugin && plugins.accountIdOf(detailsPlugin)
  if (!detailsId) return null

  const sources: AccountComicSource[] = [
    {
      pluginId: detailsId,
      siteId: detailsSiteId,
      ...(detailsSource.sourceSiteUrl?.trim() ? { siteUrl: detailsSource.sourceSiteUrl.trim() } : {}),
      role: 'details'
    }
  ]

  // The comic's id on each plugin's site, from the sources the library recorded.
  const siteIds = new Map<string, string>([[detailsId, detailsSiteId]])
  for (const source of linked) {
    const plugin = plugins.find(source.pluginId, source.pluginTag)
    const id = plugin && plugins.accountIdOf(plugin)
    const siteId = source.sourceSiteId?.trim()
    if (id && siteId && !siteIds.has(id)) siteIds.set(id, siteId)
  }

  const chapterPlugins = new Set<string>()
  for (const chapter of comic.chapters ?? []) {
    for (const variant of chapter.variants ?? []) {
      const own = ownPlugin(variant.sourceData)
      const plugin =
        plugins.find(own.id, own.tag) ?? plugins.find(variant.pluginId, variant.pluginTag)
      if (!plugin) continue
      const id = plugins.accountIdOf(plugin)
      if (!id) return null // chapters from a plugin that stays on this device
      chapterPlugins.add(id)
    }
  }
  for (const id of chapterPlugins) {
    const siteId = siteIds.get(id)
    sources.push({ pluginId: id, ...(siteId ? { siteId } : {}), role: 'chapters' })
  }
  return sources
}

/** Whether two source lists say the same thing, whatever their order. */
export const sameSources = (left: AccountComicSource[], right: AccountComicSource[]) => {
  const key = (source: AccountComicSource) =>
    `${source.role}|${source.pluginId}|${source.siteId ?? ''}|${source.siteUrl ?? ''}`
  const a = left.map(key).sort()
  const b = right.map(key).sort()
  return a.length === b.length && a.every((entry, index) => entry === b[index])
}
