import { create } from 'zustand'
import {
  callPlugin,
  dbGet,
  normalizeChapterPages,
  supportsOnDemandPageList,
  type ResolvedPage
} from 'services'

interface PluginRecordData {
  endpoint?: string
  url?: string
  metadataEndpoint?: string
  features?: unknown
  [key: string]: unknown
}

export interface ChapterPageFetchRequest {
  requestKey: string
  pluginId: string
  chapterSiteId: string
}

export interface ChapterPageFetchEntry {
  status: 'idle' | 'loading' | 'success' | 'error' | 'unsupported'
  pages: ResolvedPage[]
  error: string | null
}

interface ChapterPageFetchStore {
  entries: Record<string, ChapterPageFetchEntry>
  fetchPagesForChapter: (request: ChapterPageFetchRequest) => Promise<ChapterPageFetchEntry>
  clearPagesForChapter: (requestKey: string) => void
  /** A page's address stopped working: gets the chapter's pages again and replaces the failed ones. */
  renewPage: (request: ChapterPageFetchRequest, failedUrl: string) => Promise<void>
}

const emptyEntry = (status: ChapterPageFetchEntry['status'], error: string | null = null): ChapterPageFetchEntry => ({
  status,
  pages: [],
  error
})

const inFlightRequests = new Map<string, Promise<ChapterPageFetchEntry>>()

/** The chapter's pages from its plugin. Throws when they couldn't be asked for. */
const loadPages = async ({ pluginId, chapterSiteId }: ChapterPageFetchRequest): Promise<ChapterPageFetchEntry> => {
  const plugin = (await dbGet<PluginRecordData>('plugins', pluginId))?.data
  if (!plugin) return emptyEntry('error', 'Plugin not installed')

  let supported = supportsOnDemandPageList(plugin.features)
  if (supported === undefined) {
    // Fails when offline: that's an error to retry, not a plugin without pages.
    const metadata = await callPlugin<{ features?: unknown } | null>(pluginId, 'metadata')
    supported = supportsOnDemandPageList(metadata?.features)
  }
  if (supported !== true) return emptyEntry('unsupported')

  const pages = normalizeChapterPages(await callPlugin<unknown>(pluginId, 'getPages', { chapterSiteId }))
  return { status: 'success', pages, error: null }
}

/** New addresses aren't asked for again sooner than this: a page can also just be missing. */
const RENEW_GAP_MS = 60_000
const renewals = new Map<string, { failed: Set<string>; running: boolean; doneAt: number }>()

export const useChapterPageFetchStore = create<ChapterPageFetchStore>((set, get) => ({
  entries: {},
  fetchPagesForChapter: async (request) => {
    const { requestKey } = request
    const current = get().entries[requestKey]
    const existing = inFlightRequests.get(requestKey)
    if (existing) return existing
    if (current?.status === 'loading' || current?.status === 'success') return current

    const save = (entry: ChapterPageFetchEntry) => {
      set((state) => ({ entries: { ...state.entries, [requestKey]: entry } }))
      return entry
    }

    save(emptyEntry('loading'))
    const promise = loadPages(request)
      .catch((error: unknown) =>
        emptyEntry('error', error instanceof Error ? error.message : 'Failed to fetch pages')
      )
      .then((entry) => {
        // Whatever happened, the next attempt starts a new request.
        inFlightRequests.delete(requestKey)
        return save(entry)
      })
    inFlightRequests.set(requestKey, promise)
    return promise
  },
  renewPage: async (request, failedUrl) => {
    const { requestKey } = request
    const renewal = renewals.get(requestKey) ?? { failed: new Set<string>(), running: false, doneAt: 0 }
    renewals.set(requestKey, renewal)
    renewal.failed.add(failedUrl)
    if (renewal.running || Date.now() - renewal.doneAt < RENEW_GAP_MS) return
    renewal.running = true
    try {
      const { status, pages } = await loadPages(request)
      if (status !== 'success' || pages.length === 0) return
      renewal.doneAt = Date.now()
      const entry = get().entries[requestKey]
      if (entry?.status !== 'success') return
      // Pages already on the screen keep their address, so they don't load again.
      const next =
        entry.pages.length === pages.length
          ? entry.pages.map((page, index) => (renewal.failed.has(page.url) ? pages[index] : page))
          : pages
      renewal.failed.clear()
      set((state) => ({
        entries: { ...state.entries, [requestKey]: { ...entry, pages: next } }
      }))
    } catch {
      // Still offline: the page's next retry asks again.
    } finally {
      renewal.running = false
    }
  },
  clearPagesForChapter: (requestKey) =>
    set((state) => {
      if (!state.entries[requestKey]) return state
      const nextEntries = { ...state.entries }
      delete nextEntries[requestKey]
      return { entries: nextEntries }
    })
}))
