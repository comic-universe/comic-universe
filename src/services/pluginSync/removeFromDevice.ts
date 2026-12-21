import type { QueryClient } from '@tanstack/react-query'
import {
  dbDelete,
  deleteLibraryComic,
  listPluginComics,
  restQueryKeys,
  type DbRecord
} from 'services'
import { useAppStore } from 'stores'
import type { LocalPluginData } from './syncable'

/** The comics that go with this plugin: it gives their details or all their chapters. */
export const comicsRemovedWith = (record: DbRecord<LocalPluginData>) =>
  listPluginComics(record.id, record.data.tag)

/**
 * Removes a plugin from this device together with the comics that depend on it, downloaded
 * chapters included. Reading progress stays, so a comic added again picks up where it was.
 * Returns the ids of the comics removed.
 */
export async function removeFromDevice(record: DbRecord<LocalPluginData>): Promise<string[]> {
  const comics = await comicsRemovedWith(record)
  for (const comic of comics) await deleteLibraryComic(comic.comicId)
  await dbDelete('plugins', record.id)
  return comics.map((comic) => comic.comicId)
}

/** After removing comics: refresh the library and leave a comic that is gone. */
export async function afterComicsRemoved(queryClient: QueryClient, comicIds: string[]) {
  if (comicIds.length === 0) return
  const { selectedWorkId, setSelectedWorkId } = useAppStore.getState()
  if (selectedWorkId && comicIds.includes(selectedWorkId)) setSelectedWorkId(null)
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: restQueryKeys.library }),
    queryClient.invalidateQueries({ queryKey: ['rest', 'library', 'comic'] }),
    queryClient.invalidateQueries({ queryKey: ['rest', 'library', 'chapters'] })
  ])
}
