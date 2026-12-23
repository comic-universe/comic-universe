import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  apiHealthCheck,
  getDownloadSettings,
  listDownloads,
  pauseDownload,
  removeDownload,
  resumeDownload,
  saveDownloadSettings,
  startDownload,
  type DownloadStatus,
  type TorrentNetwork,
  downloadLibraryChaptersOffline,
  deleteLibraryComic,
  dbFind,
  dbList,
  dbUpsert,
  getChapterPages,
  getPluginConfigStatus,
  getLibraryChapterPages,
  getLibraryComic,
  listChaptersByComicId,
  listLibraryComics,
  listComics,
  markChaptersReadState,
  migrateLegacyDatabase,
  type ChapterData,
  type ComicData,
  type DownloadOfflineChaptersPayload,
  type DownloadOfflineChaptersResponse,
  type DbRecord,
  type DbTable,
  type LibraryListItem,
  type MarkChaptersPayload,
  type MarkChaptersResponse,
  type MigrateLegacyResponse
} from './restClient'
import type { ComicMetadata } from './libraryModel'

type JsonRecord = Record<string, unknown>

export const restQueryKeys = {
  health: ['rest', 'health'] as const,
  dbList: (table: DbTable, limit: number, offset: number) =>
    ['rest', 'db', 'list', table, limit, offset] as const,
  dbFind: (table: DbTable, jsonPath: string, value: unknown, limit?: number) =>
    ['rest', 'db', 'find', table, jsonPath, value, limit] as const,
  comics: ['rest', 'comics', 'list'] as const,
  library: ['rest', 'library', 'list'] as const,
  libraryComic: (comicId: string) => ['rest', 'library', 'comic', comicId] as const,
  chaptersByComicId: (comicId: string) => ['rest', 'chapters', 'comic', comicId] as const,
  chapterPages: (chapterId: string) => ['rest', 'chapters', chapterId, 'pages'] as const,
  libraryChapterPages: (comicId: string, chapterId: string) =>
    ['rest', 'library', 'chapters', comicId, chapterId, 'pages'] as const,
  pluginConfig: ['rest', 'plugins', 'config'] as const,
  downloads: ['rest', 'downloads'] as const,
  downloadSettings: ['rest', 'downloads', 'settings'] as const
}

export function useApiHealthQuery() {
  return useQuery({
    queryKey: restQueryKeys.health,
    queryFn: apiHealthCheck,
    staleTime: 30_000
  })
}

export function useDbListQuery<T extends JsonRecord = JsonRecord>(
  table: DbTable,
  limit = 200,
  offset = 0
) {
  return useQuery<Array<DbRecord<T>>>({
    queryKey: restQueryKeys.dbList(table, limit, offset),
    queryFn: () => dbList<T>(table, limit, offset)
  })
}

export function useDbFindQuery<T extends JsonRecord = JsonRecord>(
  table: DbTable,
  jsonPath: string,
  value: unknown,
  limit?: number,
  enabled = true
) {
  return useQuery<Array<DbRecord<T>>>({
    queryKey: restQueryKeys.dbFind(table, jsonPath, value, limit),
    queryFn: () => dbFind<T>(table, jsonPath, value, limit),
    enabled
  })
}

export function useListComicsQuery() {
  return useQuery<Array<DbRecord<ComicData>>>({
    queryKey: restQueryKeys.comics,
    queryFn: listComics
  })
}

export function useListChaptersByComicIdQuery(comicId: string | null | undefined) {
  return useQuery<Array<DbRecord<ChapterData>>>({
    queryKey: restQueryKeys.chaptersByComicId(comicId ?? ''),
    queryFn: () => listChaptersByComicId(comicId as string),
    enabled: Boolean(comicId)
  })
}

export function useChapterPagesQuery(chapterId: string | null | undefined) {
  return useQuery({
    queryKey: restQueryKeys.chapterPages(chapterId ?? ''),
    queryFn: () => getChapterPages(chapterId as string),
    enabled: Boolean(chapterId)
  })
}

export function useLibraryListQuery() {
  return useQuery<LibraryListItem[]>({
    queryKey: restQueryKeys.library,
    queryFn: listLibraryComics
  })
}

export function useLibraryComicQuery(comicId: string | null | undefined) {
  return useQuery<ComicMetadata>({
    queryKey: restQueryKeys.libraryComic(comicId ?? ''),
    queryFn: () => getLibraryComic<ComicMetadata>(comicId as string),
    enabled: Boolean(comicId)
  })
}

export function useLibraryChapterPagesQuery(comicId: string | null | undefined, chapterId: string | null | undefined) {
  return useQuery({
    queryKey: restQueryKeys.libraryChapterPages(comicId ?? '', chapterId ?? ''),
    queryFn: () => getLibraryChapterPages(comicId as string, chapterId as string),
    enabled: Boolean(comicId && chapterId)
  })
}

export function useDbUpsertMutation<T extends JsonRecord = JsonRecord>() {
  return useMutation({
    mutationFn: (params: { table: DbTable; data: T; id?: string }) =>
      dbUpsert<T>(params.table, params.data, params.id)
  })
}

export function useMigrateLegacyDatabaseMutation() {
  return useMutation<MigrateLegacyResponse, Error, { legacyDbPath?: string } | void>({
    mutationFn: (params) => migrateLegacyDatabase(params?.legacyDbPath)
  })
}

export function useMarkChaptersReadStateMutation() {
  return useMutation<MarkChaptersResponse, Error, MarkChaptersPayload>({
    mutationFn: (payload) => markChaptersReadState(payload)
  })
}

export function useDeleteLibraryComicMutation() {
  return useMutation<{ deleted: boolean }, Error, string>({
    mutationFn: (comicId) => deleteLibraryComic(comicId)
  })
}

export function useDownloadLibraryChaptersOfflineMutation() {
  return useMutation<
    DownloadOfflineChaptersResponse,
    Error,
    { comicId: string; payload: DownloadOfflineChaptersPayload }
  >({
    mutationFn: ({ comicId, payload }) => downloadLibraryChaptersOffline(comicId, payload)
  })
}

/** Which installed plugins have settings on this device (never the settings themselves). */
export function usePluginConfigStatusQuery() {
  return useQuery({
    queryKey: restQueryKeys.pluginConfig,
    queryFn: getPluginConfigStatus,
    select: (status) => new Set(status.configured)
  })
}

const ACTIVE_DOWNLOAD_STATES = new Set(['queued', 'starting', 'downloading'])

/** Every download, followed every second and a half while one is running. */
export function useDownloadsQuery() {
  return useQuery({
    queryKey: restQueryKeys.downloads,
    queryFn: listDownloads,
    refetchInterval: (query) =>
      (query.state.data ?? []).some((download) => ACTIVE_DOWNLOAD_STATES.has(download.state)) ? 1500 : 10_000
  })
}

export function useDownloadSettingsQuery() {
  return useQuery({ queryKey: restQueryKeys.downloadSettings, queryFn: getDownloadSettings })
}

export function useSaveDownloadSettingsMutation() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (torrentNetwork: TorrentNetwork) => saveDownloadSettings(torrentNetwork),
    onSuccess: (settings) => queryClient.setQueryData(restQueryKeys.downloadSettings, settings)
  })
}

/** Pause, resume, remove or keep a download; the list follows. */
export function useDownloadActionMutation() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({ action, download }: { action: 'pause' | 'resume' | 'remove' | 'keep'; download: DownloadStatus }) => {
      if (action === 'pause') await pauseDownload(download.id)
      else if (action === 'resume') await resumeDownload(download.id)
      else if (action === 'remove') await removeDownload(download.id)
      else await startDownload(download, true)
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: restQueryKeys.downloads })
  })
}
