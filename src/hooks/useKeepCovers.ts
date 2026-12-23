import { useEffect } from 'react'
import { getSmallComicCoverUrl, onRecoveryCheck, useLibraryListQuery } from 'services'

/** By comic id. Holding the images keeps the browser from dropping them between screens. */
const kept = new Map<string, HTMLImageElement>()

/** A kept cover's width over its height, so its place has the right shape before it's drawn. */
export const keptCoverRatio = (comicId: string): number | undefined => {
  const image = kept.get(comicId)
  return image?.naturalWidth && image.naturalHeight ? image.naturalWidth / image.naturalHeight : undefined
}

/**
 * Loads the library's small covers when idle and keeps them, so the list, the catalog and the
 * comic's page show them at once every time they open. One that failed isn't kept: it's asked for
 * again when the connection comes back.
 */
export function useKeepCovers() {
  const library = useLibraryListQuery().data

  useEffect(() => {
    if (!library) return
    const idle = window.requestIdleCallback ?? ((callback: () => void) => window.setTimeout(callback, 200))
    const cancelIdle = window.cancelIdleCallback ?? window.clearTimeout
    /** Only listens while a cover has failed. */
    let stop: (() => void) | undefined
    let left = false
    const load = () => {
      const ids = new Set(library.map((comic) => comic.comicId))
      for (const id of kept.keys()) if (!ids.has(id)) kept.delete(id)
      for (const comic of library) {
        const src = getSmallComicCoverUrl(comic)
        if (kept.get(comic.comicId)?.src === new URL(src).href) continue
        const image = new Image()
        image.onerror = () => {
          if (kept.get(comic.comicId) === image) kept.delete(comic.comicId)
          if (left) return
          stop ??= onRecoveryCheck((cause) => {
            if (cause === 'timer') return
            stop?.()
            stop = undefined
            load()
          })
        }
        image.decoding = 'async'
        image.src = src
        void image.decode().catch(() => undefined)
        kept.set(comic.comicId, image)
      }
    }
    // The animated background can keep the page from ever being idle.
    const handle = idle(load, { timeout: 1_000 })
    return () => {
      left = true
      cancelIdle(handle)
      stop?.()
    }
  }, [library])
}
