import { onRecoveryCheck } from './recovery'

/**
 * Reading progress the local API couldn't save. A vertical chapter is loaded whole, so reading
 * goes on without the API (iOS closes it while the app is in the background): the last page of
 * each chapter waits here and is saved when the API answers again, also after leaving the reader.
 */
const waiting = new Map<string, () => Promise<unknown>>()
let stop: (() => void) | undefined

const retryAll = () => {
  for (const [chapterId, save] of [...waiting]) void saveProgress(chapterId, save).catch(() => undefined)
}

/** Saves a chapter's progress with `save`; if that fails, tries again until it or a newer one works. */
export const saveProgress = async (chapterId: string, save: () => Promise<unknown>): Promise<void> => {
  // Takes the place of what waited for this chapter: it's newer, or the same one tried again.
  waiting.set(chapterId, save)
  try {
    await save()
    if (waiting.get(chapterId) === save) waiting.delete(chapterId)
  } finally {
    if (waiting.size === 0) {
      stop?.()
      stop = undefined
    } else {
      stop ??= onRecoveryCheck(retryAll)
    }
  }
}
