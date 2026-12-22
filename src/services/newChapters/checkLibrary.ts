import { dbList, getLibraryComic, listLibraryComics, type ComicMetadata } from 'services'
import {
  listInstalledPlugins,
  refreshComicChaptersFromSources,
  type PluginRecordData
} from 'windows/SearchContentWindow/pluginApi'

/** A pause between comics, so a big library doesn't flood the plugins. */
const PAUSE_MS = 1500

const pause = (ms: number) => new Promise((resolve) => window.setTimeout(resolve, ms))

/**
 * Asks the plugins of every comic in the library for its chapters, one comic at a time, as
 * "Fetch new chapters" does. Calls `onNew` for each comic that got chapters, with how many.
 * A comic whose plugins fail is skipped until the next check.
 */
export async function checkLibraryForNewChapters(
  onNew: (comicId: string, added: number) => Promise<void> | void,
  shouldStop: () => boolean = () => false
): Promise<void> {
  const plugins = listInstalledPlugins(await dbList<PluginRecordData>('plugins', 1000)).filter(
    (plugin) => plugin.enabled
  )
  if (plugins.length === 0) return

  for (const item of await listLibraryComics()) {
    if (shouldStop()) return
    try {
      const comic = await getLibraryComic<ComicMetadata>(item.comicId)
      const before = comic.chapters?.length ?? 0
      const result = await refreshComicChaptersFromSources(comic, plugins)
      if (result.sourcesChecked === 0) continue
      const after = (await getLibraryComic<ComicMetadata>(item.comicId)).chapters?.length ?? before
      if (after > before) await onNew(item.comicId, after - before)
    } catch (error) {
      console.warn('[new-chapters]', item.comicId, error)
    }
    await pause(PAUSE_MS)
  }
}
