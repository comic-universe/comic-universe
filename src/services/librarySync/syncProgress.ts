import {
  acknowledgeProgress,
  applyRemoteProgress,
  listAccountProgress,
  pendingProgress,
  queueAllProgress,
  saveAccountProgress,
  type ProgressChange
} from 'services'
import type { AccountSyncState } from './state'

/** The website takes up to 500 readings per request. */
const SEND_BATCH = 500
/** Pages of readings fetched per sync; the rest come at the next one. */
const MAX_PAGES = 20

/** Ids as the account accepts them (the website's comicIdSchema and chapterIdSchema). */
const comicId = /^comic:[A-Za-z0-9_.:~-]+$/
const chapterId = /^chapter:[A-Za-z0-9_.:~-]+$/
const sendable = (change: ProgressChange) =>
  comicId.test(change.comicId) &&
  chapterId.test(change.chapterId) &&
  change.comicId.length <= 300 &&
  change.chapterId.length <= 300

/** Sends this device's readings waiting for the account. Returns how many went. */
export async function sendProgress(token: string, state: AccountSyncState): Promise<number> {
  if (!state.progressQueued) {
    // The first sync with this account: everything read here goes, and the latest reading of
    // each chapter wins against what other devices sent.
    await queueAllProgress()
    state.progressQueued = true
  }
  const queued = await pendingProgress()
  const refused = queued.filter((change) => !sendable(change))
  // Readings of comics the account can't hold (older id formats) would wait forever.
  if (refused.length) await acknowledgeProgress(refused)
  const ready = queued.filter(sendable)
  for (let start = 0; start < ready.length; start += SEND_BATCH) {
    const batch = ready.slice(start, start + SEND_BATCH)
    await saveAccountProgress(token, batch)
    await acknowledgeProgress(batch)
  }
  return ready.length
}

/**
 * Applies readings that changed on the account. Returns the comics whose progress changed, and
 * whether every reading came (or more wait for the next sync).
 */
export async function receiveProgress(
  token: string,
  state: AccountSyncState
): Promise<{ comics: string[]; complete: boolean }> {
  const comics = new Set<string>()
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const { progress, revision, more } = await listAccountProgress(token, state.progressRevision)
    if (progress.length) {
      for (const id of await applyRemoteProgress(progress)) comics.add(id)
    }
    state.progressRevision = revision
    if (!more) return { comics: [...comics], complete: true }
  }
  return { comics: [...comics], complete: false }
}
