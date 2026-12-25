const normalizeBaseUrl = (value: string): string => value.replace(/\/+$/, '');

const API_BASE_URL_STORAGE_KEY = "comic-universe:api-base-url";

const defaultApiBaseUrl = normalizeBaseUrl(
  import.meta.env.VITE_API_BASE_URL || "http://127.0.0.1:8787/api",
);

const readPersistedApiBaseUrl = (): string => {
  if (typeof window === "undefined") return defaultApiBaseUrl;

  const globalValue = (window as Window & { __CU_API_BASE_URL__?: string }).__CU_API_BASE_URL__;
  if (typeof globalValue === "string" && globalValue.trim()) {
    return normalizeBaseUrl(globalValue);
  }

  const storedValue = window.localStorage.getItem(API_BASE_URL_STORAGE_KEY);
  if (typeof storedValue === "string" && storedValue.trim()) {
    return normalizeBaseUrl(storedValue);
  }

  return defaultApiBaseUrl;
};

const persistApiBaseUrl = (value: string): void => {
  if (typeof window === "undefined") return;
  (window as Window & { __CU_API_BASE_URL__?: string }).__CU_API_BASE_URL__ = value;
  window.localStorage.setItem(API_BASE_URL_STORAGE_KEY, value);
};

let runtimeApiBaseUrl = readPersistedApiBaseUrl();

export type DbTable =
  | "comics"
  | "chapters"
  | "read_progress"
  | "plugins"
  | "changelog"
  | "app_state"
  | "works"
  | "canonical_chapters"
  | "chapter_variants"
  | "chapter_mappings";

export interface DbRecord<T = Record<string, unknown>> {
  id: string;
  data: T;
  created_at: string;
  updated_at: string;
}

export interface MigrateLegacyResponse {
  performed: boolean;
  importedRows: number;
  legacyDbPath?: string;
}

export interface ChapterPage {
  index: number;
  fileName: string;
  url: string;
}

export interface ChapterPagesResponse {
  chapterId: string;
  comicId: string;
  comicName: string;
  chapterName: string;
  pageCount: number;
  pages: ChapterPage[];
}

export interface LibraryListItem {
  comicId: string
  slug: string
  title: string
  descriptionPreview?: string | null
  coverUrl?: string | null
  status?: string | null
  contentType?: string | null
  languages: string[]
  sourceKeys: string[]
  chapterCount: number
  offlineChapterCount: number
  metadataPath: string
  updatedAt: string
}

export interface MarkChaptersPayload {
  chapterIds: string[];
  read: boolean;
}

export interface MarkChaptersResponse {
  updated: number;
  skipped: number;
}

export interface ImportComicPayload {
  data: {
    targetComicId?: string
    /** The id for a new comic that comes from the account. */
    comicId?: string
    comic: Record<string, unknown>
    chapters: Array<Record<string, unknown>>
  }
}

export interface ImportComicResponse {
  comicId: string
  chaptersImported: number
  chaptersSkipped: number
}

export interface DownloadOfflineChaptersPayload {
  variantIds: string[]
}

export interface DownloadOfflineChaptersResponse {
  comicId: string
  requested: number
  /** Being saved in the background: they show up in the downloads. */
  queued: number;
  downloaded: number
  skipped: number
  failed: number
}

export interface ComicData {
  name?: string;
  synopsis?: string;
  hasOffline?: boolean;
  [key: string]: unknown;
}

export interface ChapterData {
  comicId?: string;
  name?: string;
  number?: string;
  hasOffline?: number | boolean;
  [key: string]: unknown;
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), 4000);

  let response: Response;
  try {
    response = await fetch(url, {
      headers: {
        "Content-Type": "application/json",
        ...(init?.headers ?? {}),
      },
      ...init,
      signal: init?.signal ?? controller.signal,
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      throw new Error("REST request timed out");
    }
    throw error;
  } finally {
    window.clearTimeout(timeoutId);
  }

  const text = await response.text();
  if (!response.ok) {
    throw new Error(`REST request failed (${response.status}): ${text}`);
  }

  return JSON.parse(text) as T;
}

export async function apiHealthCheck(): Promise<string> {
  const payload = await requestJson<{ status: string }>(`${runtimeApiBaseUrl}/health`);
  return payload.status;
}

export async function dbUpsert<T extends Record<string, unknown>>(
  table: DbTable,
  data: T,
  id?: string,
): Promise<DbRecord<T>> {
  return requestJson<DbRecord<T>>(`${runtimeApiBaseUrl}/db/${table}`, {
    method: "POST",
    body: JSON.stringify({ id, data }),
  });
}

export async function dbFind<T extends Record<string, unknown>>(
  table: DbTable,
  jsonPath: string,
  value: unknown,
  limit?: number,
): Promise<Array<DbRecord<T>>> {
  return requestJson<Array<DbRecord<T>>>(`${runtimeApiBaseUrl}/db/${table}/find`, {
    method: "POST",
    body: JSON.stringify({ jsonPath, value, limit }),
  });
}

export async function dbGet<T extends Record<string, unknown>>(
  table: DbTable,
  id: string,
): Promise<DbRecord<T> | null> {
  try {
    return await requestJson<DbRecord<T>>(`${runtimeApiBaseUrl}/db/${table}/${encodeURIComponent(id)}`);
  } catch (error) {
    if (error instanceof Error && error.message.includes("(404)")) {
      return null;
    }
    throw error;
  }
}

export async function dbDelete(
  table: DbTable,
  id: string,
): Promise<{ deleted: boolean }> {
  return requestJson<{ deleted: boolean }>(`${runtimeApiBaseUrl}/db/${table}/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
}

export async function dbList<T extends Record<string, unknown>>(
  table: DbTable,
  limit = 200,
  offset = 0,
): Promise<Array<DbRecord<T>>> {
  return requestJson<Array<DbRecord<T>>>(
    `${runtimeApiBaseUrl}/db/${table}?limit=${limit}&offset=${offset}`,
  );
}

export async function listComics(): Promise<Array<DbRecord<ComicData>>> {
  return dbList<ComicData>("comics", 500, 0);
}

export async function listChaptersByComicId(
  comicId: string,
): Promise<Array<DbRecord<ChapterData>>> {
  return dbFind<ChapterData>("chapters", "comicId", comicId, 2000);
}

export async function migrateLegacyDatabase(
  legacyDbPath?: string,
): Promise<MigrateLegacyResponse> {
  return requestJson<MigrateLegacyResponse>(`${runtimeApiBaseUrl}/admin/migrate-legacy`, {
    method: "POST",
    body: JSON.stringify({ legacyDbPath }),
  });
}

export async function getChapterPages(chapterId: string): Promise<ChapterPagesResponse> {
  return requestJson<ChapterPagesResponse>(`${runtimeApiBaseUrl}/chapters/${chapterId}/pages`);
}

export async function markChaptersReadState(
  payload: MarkChaptersPayload,
): Promise<MarkChaptersResponse> {
  return requestJson<MarkChaptersResponse>(`${runtimeApiBaseUrl}/chapters/mark`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function listLibraryComics(): Promise<LibraryListItem[]> {
  return requestJson<LibraryListItem[]>(`${runtimeApiBaseUrl}/library`)
}

/** The comics that go when this plugin is removed: it gives their details or all their chapters. */
export async function listPluginComics(
  pluginId: string,
  pluginTag?: string | null
): Promise<LibraryListItem[]> {
  const query = new URLSearchParams({ pluginId })
  if (pluginTag) query.set('pluginTag', pluginTag)
  return requestJson<LibraryListItem[]>(`${runtimeApiBaseUrl}/library/plugin-comics?${query}`)
}

/** A reading for the account, or from it (src-tauri `ProgressChange`). */
export interface ProgressChange {
  comicId: string
  chapterId: string
  page: number
  totalPages: number
  cleared: boolean
  readAt: string
}

/** Readings saved here and not yet on the account. */
export async function pendingProgress(): Promise<ProgressChange[]> {
  return requestJson<ProgressChange[]>(`${runtimeApiBaseUrl}/sync/progress/pending`)
}

/** The account has these readings: drop them from the queue. */
export async function acknowledgeProgress(changes: ProgressChange[]): Promise<number> {
  const { count } = await requestJson<{ count: number }>(
    `${runtimeApiBaseUrl}/sync/progress/acknowledge`,
    { method: 'POST', body: JSON.stringify({ changes }) }
  )
  return count
}

/** Queues every reading on this device, for its first sync with an account. */
export async function queueAllProgress(): Promise<number> {
  const { count } = await requestJson<{ count: number }>(
    `${runtimeApiBaseUrl}/sync/progress/queue-all`,
    { method: 'POST' }
  )
  return count
}

/**
 * A preference for the account, or from it (src-tauri `PreferenceChange`): scope is a comic id
 * or `search`.
 */
export interface PreferenceChange {
  scope: string
  data: Record<string, unknown>
  changedAt: string
}

/** Preferences changed here and not yet on the account. */
export async function pendingPreferences(): Promise<PreferenceChange[]> {
  return requestJson<PreferenceChange[]>(`${runtimeApiBaseUrl}/sync/preferences/pending`)
}

/** The account has these preferences: drop them from the queue. */
export async function acknowledgePreferences(changes: PreferenceChange[]): Promise<number> {
  const { count } = await requestJson<{ count: number }>(
    `${runtimeApiBaseUrl}/sync/preferences/acknowledge`,
    { method: 'POST', body: JSON.stringify({ changes }) }
  )
  return count
}

/** Queues every preference on this device, for its first sync with an account. */
export async function queueAllPreferences(): Promise<number> {
  const { count } = await requestJson<{ count: number }>(
    `${runtimeApiBaseUrl}/sync/preferences/queue-all`,
    { method: 'POST' }
  )
  return count
}

/** Applies preferences from the account where newer; returns the scopes that changed. */
export async function applyRemotePreferences(changes: PreferenceChange[]): Promise<string[]> {
  const { scopes } = await requestJson<{ scopes: string[] }>(
    `${runtimeApiBaseUrl}/sync/preferences/remote`,
    { method: 'POST', body: JSON.stringify({ changes }) }
  )
  return scopes
}

/** Applies readings from the account where newer; returns the comics that changed. */
export async function applyRemoteProgress(changes: ProgressChange[]): Promise<string[]> {
  const { comicIds } = await requestJson<{ comicIds: string[] }>(
    `${runtimeApiBaseUrl}/sync/progress/remote`,
    { method: 'POST', body: JSON.stringify({ changes }) }
  )
  return comicIds
}

export async function getLibraryComic<T>(comicId: string): Promise<T> {
  return requestJson<T>(`${runtimeApiBaseUrl}/library/${comicId}`)
}

export async function deleteLibraryComic(comicId: string): Promise<{ deleted: boolean }> {
  return requestJson<{ deleted: boolean }>(`${runtimeApiBaseUrl}/library/${comicId}`, {
    method: 'DELETE'
  })
}

export async function downloadLibraryChaptersOffline(
  comicId: string,
  payload: DownloadOfflineChaptersPayload
): Promise<DownloadOfflineChaptersResponse> {
  return requestJson<DownloadOfflineChaptersResponse>(`${runtimeApiBaseUrl}/library/${comicId}/offline`, {
    method: 'POST',
    body: JSON.stringify(payload)
  })
}

export async function getLibraryChapterPages(
  comicId: string,
  chapterId: string
): Promise<ChapterPagesResponse> {
  return requestJson<ChapterPagesResponse>(
    `${runtimeApiBaseUrl}/library/${comicId}/chapters/${chapterId}/pages`
  )
}

export async function importLibraryComic(payload: ImportComicPayload): Promise<ImportComicResponse> {
  return requestJson<ImportComicResponse>(`${runtimeApiBaseUrl}/import/comic`, {
    method: 'POST',
    body: JSON.stringify(payload)
  })
}

export async function upsertLibraryVariantPages(
  comicId: string,
  chapterId: string,
  payload: {
    variantId: string
    canonicalChapterId?: string
    pluginId?: string
    pluginTag?: string
    pluginName?: string
    chapterSiteId?: string
    chapterSiteUrl?: string
    language?: string
    languageCodes?: string[]
    name?: string
    pages: Array<{ index: number; fileName: string; url: string }>
    sourceData?: unknown
  }
) {
  return requestJson(`${runtimeApiBaseUrl}/library/${comicId}/chapters/${chapterId}/variants/pages`, {
    method: 'POST',
    body: JSON.stringify(payload)
  })
}

export function getChapterPageUrl(chapterId: string, pageIndex: number): string {
  return `${runtimeApiBaseUrl}/chapters/${chapterId}/pages/${pageIndex}`;
}

export function getComicCoverUrl(comicId: string): string {
  return `${runtimeApiBaseUrl}/comics/${comicId}/cover`;
}

/** A small copy of the cover, for lists. `updatedAt` makes a new address when the comic changes. */
export function getSmallComicCoverUrl({ comicId, updatedAt }: Pick<LibraryListItem, 'comicId' | 'updatedAt'>): string {
  return `${runtimeApiBaseUrl}/comics/${comicId}/cover/small?v=${encodeURIComponent(updatedAt)}`;
}

/**
 * Remote images go through the local API: some hosts (e.g. MangaDex) send browser user agents
 * to a bot challenge that an <img> can't pass, and Android blocks plain-http (cleartext) image
 * requests from the webview. Other values are returned unchanged.
 */
export function getProxiedImageUrl(url: string): string {
  if (!url.startsWith('https://') && !url.startsWith('http://')) return url;
  return `${runtimeApiBaseUrl}/proxy/image?url=${encodeURIComponent(url)}`;
}

export function getLibraryChapterPageUrl(comicId: string, chapterId: string, pageIndex: number): string {
  return `${runtimeApiBaseUrl}/library/${comicId}/chapters/${chapterId}/pages/${pageIndex}`
}

export function setApiBaseUrl(value: string): void {
  runtimeApiBaseUrl = normalizeBaseUrl(value);
  persistApiBaseUrl(runtimeApiBaseUrl);
}

export function getApiBaseUrl(): string {
  return runtimeApiBaseUrl;
}

/** What the app may ask a plugin for (the Rust side only allows these). */
export type PluginAction =
  | "metadata"
  | "search"
  | "getDetails"
  | "getChapters"
  | "getPages"
  | "getList";

/** What the install screen shows before the user confirms. */
export interface PluginPreview {
  /** The id the plugin is saved under: from its address, or the installed plugin's. */
  id: string;
  endpoint: string;
  /** The plugin's own description of itself, cleaned by the app. */
  metadata: Record<string, unknown>;
  /** The installed plugin with this address, if any. */
  installedId: string | null;
  /** Ships with the app. */
  builtIn: boolean;
}

/** Posts to the local server; errors carry the server's own message. */
async function postLocal<T>(path: string, body: unknown, timeoutMs: number): Promise<T> {
  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(`${runtimeApiBaseUrl}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const text = await response.text();
    if (!response.ok) throw new Error(text || `Request failed (${response.status})`);
    return JSON.parse(text) as T;
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      throw new Error("The plugin took too long to answer");
    }
    throw error;
  } finally {
    window.clearTimeout(timeoutId);
  }
}

/**
 * Calls an installed plugin. The app's Rust side makes the request to the plugin's saved
 * address and cleans the answer; the webview never contacts plugins itself.
 */
export function callPlugin<T>(
  pluginId: string,
  action: PluginAction,
  body: Record<string, unknown> = {},
): Promise<T> {
  return postLocal<T>("/plugins/call", { pluginId, action, body }, 60_000);
}

/**
 * A plugin's settings from its setup page, kept by Rust on this device only and sent only to
 * that plugin. Nothing can read them back: the app only learns which plugins have some.
 */
export interface PluginConfigStatus {
  configured: string[];
}

export function savePluginConfig(pluginId: string, config: string): Promise<PluginConfigStatus> {
  return postLocal<PluginConfigStatus>("/plugins/config", { pluginId, config }, 10_000);
}

export async function forgetPluginConfig(pluginId: string): Promise<PluginConfigStatus> {
  return requestJson<PluginConfigStatus>(
    `${runtimeApiBaseUrl}/plugins/config/${encodeURIComponent(pluginId)}`,
    { method: "DELETE" },
  );
}

export function getPluginConfigStatus(): Promise<PluginConfigStatus> {
  return requestJson<PluginConfigStatus>(`${runtimeApiBaseUrl}/plugins/config`);
}

/**
 * Downloads of chapters a plugin gives as files (a link or a torrent). Rust fetches them and
 * serves their pages while they download; kept ones stay for reading offline.
 */
export type DownloadState =
  | "queued"
  | "starting"
  | "downloading"
  | "paused"
  | "waitingForWifi"
  | "complete"
  | "failed";

export interface DownloadRequest {
  pluginId: string;
  chapterSiteId: string;
  comicId?: string | null;
  chapterId?: string | null;
  title?: string | null;
  variantId?: string | null;
  /** The plugin gives this chapter as pages: they are saved into the library. */
  pages?: boolean;
}

export interface DownloadStatus extends DownloadRequest {
  id: string;
  state: DownloadState;
  /** With `pages`, the progress counts pages; otherwise bytes. */
  kind: "http" | "torrent" | "pages" | null;
  progress: { downloaded: number; total: number; complete: boolean } | null;
  /** Kept for reading offline; otherwise only streamed for reading now. */
  keep: boolean;
  pageCount: number | null;
  error: string | null;
}

export interface DownloadPages {
  id: string;
  pages: Array<{ index: number; name: string; url: string }>;
}

export type TorrentNetwork = "wifiOnly" | "any";

export function startDownload(request: DownloadRequest, keep: boolean): Promise<DownloadStatus> {
  return postLocal<DownloadStatus>("/downloads", { ...request, keep }, 60_000);
}

export function listDownloads(): Promise<DownloadStatus[]> {
  return requestJson<DownloadStatus[]>(`${runtimeApiBaseUrl}/downloads`);
}

export function pauseDownload(id: string): Promise<DownloadStatus> {
  return postLocal<DownloadStatus>(`/downloads/${encodeURIComponent(id)}/pause`, {}, 10_000);
}

export function resumeDownload(id: string): Promise<DownloadStatus> {
  return postLocal<DownloadStatus>(`/downloads/${encodeURIComponent(id)}/resume`, {}, 60_000);
}

export async function removeDownload(id: string): Promise<void> {
  const response = await fetch(`${runtimeApiBaseUrl}/downloads/${encodeURIComponent(id)}`, { method: "DELETE" });
  if (!response.ok && response.status !== 404) throw new Error(await response.text());
}

/** The pages, once the file's index has arrived (the server waits for it a while). */
export async function getDownloadPages(id: string): Promise<DownloadPages> {
  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), 60_000);
  try {
    const response = await fetch(`${runtimeApiBaseUrl}/downloads/${encodeURIComponent(id)}/pages`, {
      signal: controller.signal,
    });
    const text = await response.text();
    if (!response.ok) throw new DownloadPagesError(response.status, text);
    return JSON.parse(text) as DownloadPages;
  } finally {
    window.clearTimeout(timeoutId);
  }
}

/** 503: not here yet; 409: paused or waiting for Wi-Fi; 415/422: can't be read. */
export class DownloadPagesError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message || `Pages failed (${status})`);
  }
}

export async function getDownloadSettings(): Promise<{ torrentNetwork: TorrentNetwork }> {
  return requestJson<{ torrentNetwork: TorrentNetwork }>(`${runtimeApiBaseUrl}/downloads/settings`);
}

export async function saveDownloadSettings(torrentNetwork: TorrentNetwork): Promise<{ torrentNetwork: TorrentNetwork }> {
  return requestJson<{ torrentNetwork: TorrentNetwork }>(`${runtimeApiBaseUrl}/downloads/settings`, {
    method: "PUT",
    body: JSON.stringify({ torrentNetwork }),
  });
}

/** Looks up a plugin address without installing anything. */
export function inspectPlugin(address: string): Promise<PluginPreview> {
  return postLocal<PluginPreview>("/plugins/inspect", { address }, 30_000);
}

/** Where an installed plugin says it moved, confirmed by the new address; null if it didn't. */
export function checkPluginMove(pluginId: string): Promise<{ movedTo: string | null }> {
  return postLocal<{ movedTo: string | null }>("/plugins/moved", { pluginId }, 60_000);
}

/** Points an installed plugin to a new address, keeping its id, comics, downloads and settings. */
export function movePluginOnDevice(pluginId: string, address: string): Promise<PluginPreview> {
  return postLocal<PluginPreview>("/plugins/move", { pluginId, address }, 45_000);
}
