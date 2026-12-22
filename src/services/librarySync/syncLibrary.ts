import {
  deleteLibraryComic,
  getLibraryComic,
  listAccountComics,
  listLibraryComics,
  saveAccountComics,
  WebsiteRequestError,
  type AccountComic,
  type ComicMetadata,
  type LibraryListItem
} from 'services'
import {
  addComicFromAccount,
  type AccountComicPlugins,
  type InstalledPlugin
} from 'windows/SearchContentWindow/pluginApi'
import { accountSourcesOf, PluginDirectory, sameSources } from './comicSources'
import type { AccountSyncState } from './state'

/** The website takes up to 200 comics per request. */
const UPLOAD_BATCH = 200
/** Comics added from the account per sync: each one asks its plugins, so the rest wait. */
const ADDS_PER_SYNC = 5

export interface LibrarySyncResult {
  /** Titles of the comics added here from the account. */
  added: string[]
  /** Titles of the comics removed here because the account dropped them. */
  removed: string[]
  /** Comics removed here, by id. */
  removedIds: string[]
  /** Comics on the account still to add here (their plugins missing, or more than one sync). */
  waiting: number
}

/** Changes in the local library: the comics and when each last changed. */
export const libraryFingerprint = (items: LibraryListItem[]) =>
  items
    .map((item) => `${item.comicId}@${item.updatedAt}`)
    .sort()
    .join('|')

async function upload(token: string, comics: AccountComic[]): Promise<string[]> {
  const saved: string[] = []
  for (let start = 0; start < comics.length; start += UPLOAD_BATCH) {
    const batch = comics.slice(start, start + UPLOAD_BATCH)
    try {
      await saveAccountComics(token, batch)
      saved.push(...batch.map((comic) => comic.id))
    } catch (error) {
      // One comic the account refuses (a plugin it doesn't have yet) shouldn't hold the others.
      if (!(error instanceof WebsiteRequestError) || error.status !== 422) throw error
      for (const comic of batch) {
        try {
          await saveAccountComics(token, [comic])
          saved.push(comic.id)
        } catch (single) {
          if (!(single instanceof WebsiteRequestError) || single.status !== 422) throw single
        }
      }
    }
  }
  return saved
}

/** The installed, switched-on plugins a comic on the account needs, or null if one is missing. */
function pluginsFor(comic: AccountComic, directory: PluginDirectory): AccountComicPlugins | null {
  const detailsSource = comic.sources.find((source) => source.role === 'details' && source.siteId)
  const detailsPlugin = detailsSource && directory.find(detailsSource.pluginId)
  if (!detailsSource?.siteId || !detailsPlugin?.enabled) return null
  const chapters = comic.sources
    .filter((source) => source.role === 'chapters')
    .map((source) => ({ plugin: directory.find(source.pluginId), siteId: source.siteId ?? '' }))
    .filter((entry): entry is { plugin: InstalledPlugin; siteId: string } =>
      Boolean(entry.plugin?.enabled)
    )
  return {
    comicId: comic.id,
    details: { plugin: detailsPlugin, siteId: detailsSource.siteId, siteUrl: detailsSource.siteUrl },
    chapters
  }
}

/**
 * Makes this device's library follow the account's:
 * - comics here that the account doesn't have yet go to it (with any new sources);
 * - comics on the account that aren't here are added through their plugins, a few per sync;
 * - comics this device saw on the account and the account no longer has are removed here.
 * Comics the account refuses (from plugins that stay on this device) are left alone. When only
 * the account changed, comics already on it aren't read again: new sources come from this device.
 */
export async function syncLibrary(
  token: string,
  state: AccountSyncState,
  plugins: InstalledPlugin[],
  { localChanged, accountAdvanced }: { localChanged: boolean; accountAdvanced: boolean }
): Promise<LibrarySyncResult> {
  const result: LibrarySyncResult = { added: [], removed: [], removedIds: [], waiting: 0 }
  const directory = new PluginDirectory(plugins)
  const { comics: accountComics } = await listAccountComics(token)
  const onAccount = new Map(accountComics.map((comic) => [comic.id, comic]))
  const known = new Set(state.knownComicIds)
  const local = await listLibraryComics()

  // An empty account whose revision didn't go up had no removal made on it: that is a fault, not
  // a choice, so don't empty the library over it.
  const removals = local.filter((item) => known.has(item.comicId) && !onAccount.has(item.comicId))
  const wouldEmpty = accountComics.length === 0 && removals.length > 0 && !accountAdvanced
  if (wouldEmpty) console.warn('[library-sync] the account lists no comics; keeping the local ones')

  const previousAccount = new Set(state.previousAccountComicIds)
  const uploads: AccountComic[] = []
  for (const item of local) {
    const remote = onAccount.get(item.comicId)
    if (previousAccount.has(item.comicId) && !remote) continue
    const title = item.title?.trim() || null
    // Comics the account has without a title (saved before 3.0.0-beta.8) are sent once more.
    const titleMissing = Boolean(remote && !remote.title && title)
    if (remote && !localChanged && !titleMissing) continue
    if (!remote && known.has(item.comicId)) {
      if (wouldEmpty) continue
      await deleteLibraryComic(item.comicId)
      result.removed.push(item.title)
      result.removedIds.push(item.comicId)
      continue
    }
    const comic = await getLibraryComic<ComicMetadata>(item.comicId)
    const sources = accountSourcesOf(comic, directory)
    if (!sources) continue
    if (!remote) {
      uploads.push({ id: item.comicId, title, sources })
    } else {
      // Sources added here (a linked source) join the account's; none are dropped from there.
      const merged = [...remote.sources]
      for (const source of sources) {
        if (!merged.some((other) => sameSources([other], [source]))) merged.push(source)
      }
      if (!sameSources(merged, remote.sources) || titleMissing) {
        uploads.push({ id: item.comicId, title, sources: merged })
      }
    }
  }
  const uploaded = await upload(token, uploads)

  const here = new Set(local.map((item) => item.comicId))
  const missing = accountComics.filter((comic) => !here.has(comic.id))
  const added: string[] = []
  for (const comic of missing) {
    const needed = pluginsFor(comic, directory)
    if (!needed || added.length >= ADDS_PER_SYNC) {
      result.waiting += 1
      continue
    }
    try {
      await addComicFromAccount(needed)
      added.push(comic.id)
    } catch (error) {
      result.waiting += 1
      console.warn(`[library-sync] couldn't add ${comic.id}:`, error)
    }
  }
  if (added.length) {
    const titles = new Map((await listLibraryComics()).map((item) => [item.comicId, item.title]))
    result.added = added.map((id) => titles.get(id) ?? id)
  }

  // Comics kept over a fault stay known: otherwise the next sync would send them as new.
  const kept = wouldEmpty ? removals.map((item) => item.comicId) : []
  state.knownComicIds = [...new Set([...onAccount.keys(), ...uploaded, ...kept])].filter(
    (id) => !result.removedIds.includes(id)
  )
  return result
}
