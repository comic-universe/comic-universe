import { getAppVersion } from './appUpdates'

const normalizeBaseUrl = (value: string): string => value.replace(/\/+$/, '')

const defaultWebsiteBaseUrl = 'https://www.comicuniverse.app'

const configuredWebsiteBaseUrl = normalizeBaseUrl(
  import.meta.env.VITE_WEBSITE_API_BASE_URL || defaultWebsiteBaseUrl
)

let websiteApiBaseUrl = configuredWebsiteBaseUrl

/** A request with no answer by then counts as the site not being reached: syncs wait on these. */
const REQUEST_TIMEOUT_MS = 20_000

interface RequestErrorPayload {
  error?: string
}

/** A website request that failed: `status` is the HTTP status, or 0 when the site wasn't reached. */
export class WebsiteRequestError extends Error {
  constructor(
    message: string,
    readonly status: number
  ) {
    super(message)
  }
}

/**
 * Whether the website answered and refused the request (a bad or revoked sign-in, for example),
 * as opposed to not being reached or failing on its side: only a refusal should sign the user out.
 */
export const isWebsiteRefusal = (error: unknown): boolean =>
  error instanceof WebsiteRequestError &&
  error.status >= 400 &&
  error.status < 500 &&
  error.status !== 408 &&
  error.status !== 429

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const hasBody = init?.body !== undefined && init?.body !== null
  const baseHeaders = new Headers(init?.headers)

  // Avoid forcing CORS preflight for public website endpoints.
  // The body is still JSON, but we let fetch use its default content-type.
  if (!baseHeaders.has('Content-Type') && hasBody) {
    baseHeaders.set('Accept', 'application/json')
  }

  let response: Response
  let text: string
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)
  try {
    response = await fetch(url, {
      headers: baseHeaders,
      ...init,
      signal: controller.signal
    })
    text = await response.text()
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    throw new WebsiteRequestError(`Website network error for ${url}: ${detail}`, 0)
  } finally {
    clearTimeout(timer)
  }

  if (!response.ok) {
    let message = `Website request failed (${response.status})`
    try {
      const payload = JSON.parse(text) as RequestErrorPayload
      if (payload.error) {
        message = payload.error
      }
    } catch {
      if (text) {
        message = text
      }
    }

    throw new WebsiteRequestError(`Website request failed for ${url}: ${message}`, response.status)
  }

  return JSON.parse(text) as T
}

export interface WebsiteAppLoginRequest {
  email: string
  password: string
  userId?: string
  deviceName: string
}

export interface WebsiteAppLoginResponse {
  token: string
  expiresAt: string
  deviceName: string
  websiteUserId: string
  email: string
}

interface WebsiteUser {
  id: string
  email: string
  username: string | null
  displayName: string | null
}

export interface WebsiteVerifyTokenResponse {
  message: string
  user: WebsiteUser
  deviceName: string
  expiresAt: string
}

export interface WebsiteRegisterRequest {
  email: string
  username: string
  displayName: string
  password: string
}

export interface WebsiteRegisterResponse {
  message: string
  user: {
    id: string
    email: string
    username: string
    displayName: string
    avatarUrl: string | null
    isEmailVerified: boolean
  }
}

export interface WebsiteGenerateAppTokenRequest {
  /** The current token: the website renews only a token it issued and that wasn't signed out. */
  token: string
  userId: string
  deviceName?: string
}

export interface WebsiteGenerateAppTokenResponse {
  message: string
  token: string
  expiresAt: string
  deviceName: string
}

/**
 * The app version sent with sign-ins, so the website's device list shows it. Left out when it
 * can't be read (outside the app): the website takes requests without it.
 */
async function withAppVersion<T extends object>(payload: T): Promise<T & { appVersion?: string }> {
  try {
    const version = await getAppVersion()
    return /^\d+\.\d+\.\d+/.test(version) ? { ...payload, appVersion: version } : payload
  } catch {
    return payload
  }
}

export async function websiteAppLogin(
  payload: WebsiteAppLoginRequest
): Promise<WebsiteAppLoginResponse> {
  return requestJson<WebsiteAppLoginResponse>(`${websiteApiBaseUrl}/api/auth/app-login`, {
    method: 'POST',
    body: JSON.stringify(await withAppVersion(payload))
  })
}

export async function websiteVerifyAppToken(token: string): Promise<WebsiteVerifyTokenResponse> {
  return requestJson<WebsiteVerifyTokenResponse>(`${websiteApiBaseUrl}/api/auth/verify-app-token`, {
    method: 'POST',
    body: JSON.stringify(await withAppVersion({ token }))
  })
}

export async function websiteRegister(
  payload: WebsiteRegisterRequest
): Promise<WebsiteRegisterResponse> {
  return requestJson<WebsiteRegisterResponse>(`${websiteApiBaseUrl}/api/auth/register`, {
    method: 'POST',
    body: JSON.stringify(payload)
  })
}

export async function websiteGenerateAppToken(
  payload: WebsiteGenerateAppTokenRequest
): Promise<WebsiteGenerateAppTokenResponse> {
  return requestJson<WebsiteGenerateAppTokenResponse>(`${websiteApiBaseUrl}/api/auth/app-token`, {
    method: 'POST',
    body: JSON.stringify(await withAppVersion(payload))
  })
}

/** A plugin on the signed-in account: only where it is, the account being the source of truth. */
export interface AccountPlugin {
  /** Permanent: `plugin:host[:port]/path` of the address it was first added by. */
  id: string
  address: string
  /** For the website's account page; null until a device sends it, missing on older websites. */
  name?: string | null
  enabled: boolean
  addedAt: string
  updatedAt: string
}

const accountRequest = (token: string, method: string, body?: unknown): RequestInit => ({
  method,
  headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
  body: body === undefined ? undefined : JSON.stringify(body)
})

/** Tells the website this app follows plugins to a new address; older apps get the first one. */
const FOLLOWS_MOVES = '?moves=1'

export async function listAccountPlugins(token: string): Promise<AccountPlugin[]> {
  const { plugins } = await requestJson<{ plugins: AccountPlugin[] }>(
    `${websiteApiBaseUrl}/api/account/plugins${FOLLOWS_MOVES}`,
    accountRequest(token, 'GET')
  )
  return Array.isArray(plugins) ? plugins : []
}

export async function saveAccountPlugin(
  token: string,
  address: string,
  enabled: boolean,
  name?: string
): Promise<AccountPlugin> {
  const { plugin } = await requestJson<{ plugin: AccountPlugin }>(
    `${websiteApiBaseUrl}/api/account/plugins${FOLLOWS_MOVES}`,
    accountRequest(token, 'POST', { address, enabled, ...(name ? { name } : {}) })
  )
  return plugin
}

/** The plugin answers at `address` from now on; its id, and what points at it, stays. */
export async function moveAccountPlugin(token: string, id: string, address: string): Promise<void> {
  await requestJson(
    `${websiteApiBaseUrl}/api/account/plugins`,
    accountRequest(token, 'PATCH', { id, address })
  )
}

/** Names a plugin already on the account, if it has no name; never adds one. */
export async function nameAccountPlugin(token: string, id: string, name: string): Promise<void> {
  await requestJson<{ named: boolean }>(
    `${websiteApiBaseUrl}/api/account/plugins`,
    accountRequest(token, 'PATCH', { id, name })
  )
}

export async function removeAccountPlugin(token: string, id: string): Promise<void> {
  await requestJson<{ removed: string }>(
    `${websiteApiBaseUrl}/api/account/plugins?id=${encodeURIComponent(id)}`,
    accountRequest(token, 'DELETE')
  )
}

export function setWebsiteApiBaseUrl(value: string): void {
  websiteApiBaseUrl = normalizeBaseUrl(value)
}

export function getWebsiteApiBaseUrl(): string {
  return websiteApiBaseUrl
}

export type AccountPart = 'plugins' | 'library' | 'progress' | 'preferences'

/** What changed on the account, in one small request. */
export interface AccountStatus {
  /** Raised by every change. */
  revision: number
  /** When each part last changed (null: never), to download only the parts that moved. */
  changed: Record<AccountPart, string | null> | null
  /** The oldest app version the website still works with; null while every one does. */
  minimumAppVersion: string | null
}

export async function getAccountStatus(token: string): Promise<AccountStatus> {
  const { revision, changed, minimumAppVersion } = await requestJson<Partial<AccountStatus>>(
    `${websiteApiBaseUrl}/api/account/sync`,
    accountRequest(token, 'GET')
  )
  return { revision: Number(revision) || 0, changed: changed ?? null, minimumAppVersion: minimumAppVersion ?? null }
}

/** Where a comic comes from, on the account (the website's `AccountComicSource`). */
export interface AccountComicSource {
  pluginId: string
  siteId?: string
  siteUrl?: string
  role: 'details' | 'chapters'
}

/**
 * A comic on the account: its id and where it comes from, plus its title for the account page.
 * Never the rest of what the plugins return.
 */
export interface AccountComic {
  id: string
  /** Plain text the website cleans; null when no device sent it yet. */
  title?: string | null
  sources: AccountComicSource[]
  addedAt?: string
  updatedAt?: string
}

export async function listAccountComics(
  token: string
): Promise<{ comics: AccountComic[]; revision: number }> {
  const { comics, revision } = await requestJson<{ comics: AccountComic[]; revision: number }>(
    `${websiteApiBaseUrl}/api/account/library`,
    accountRequest(token, 'GET')
  )
  return { comics: Array.isArray(comics) ? comics : [], revision: Number(revision) || 0 }
}

/** Up to 200 comics per call (the website's MAX_COMICS_PER_REQUEST). */
export async function saveAccountComics(token: string, comics: AccountComic[]): Promise<void> {
  await requestJson(`${websiteApiBaseUrl}/api/account/library`, {
    ...accountRequest(token, 'POST'),
    body: JSON.stringify({
      comics: comics.map((comic) => ({
        id: comic.id,
        ...(comic.title ? { title: comic.title } : {}),
        sources: comic.sources
      }))
    })
  })
}

export async function removeAccountComic(token: string, id: string): Promise<void> {
  await requestJson(
    `${websiteApiBaseUrl}/api/account/library?id=${encodeURIComponent(id)}`,
    accountRequest(token, 'DELETE')
  )
}

/** A reading on the account; `revision` comes in answers only. */
export interface AccountProgress {
  comicId: string
  chapterId: string
  page: number
  totalPages: number
  cleared: boolean
  readAt: string
  revision?: number
}

export async function listAccountProgress(
  token: string,
  after: number
): Promise<{ progress: AccountProgress[]; revision: number; more: boolean }> {
  const answer = await requestJson<{
    progress: AccountProgress[]
    revision: number
    more: boolean
  }>(`${websiteApiBaseUrl}/api/account/progress?after=${after}`, accountRequest(token, 'GET'))
  return {
    progress: Array.isArray(answer.progress) ? answer.progress : [],
    revision: Number(answer.revision) || after,
    more: Boolean(answer.more)
  }
}

/** Up to 500 readings per call (the website's MAX_PROGRESS_PER_REQUEST). */
export async function saveAccountProgress(
  token: string,
  entries: AccountProgress[]
): Promise<void> {
  await requestJson(`${websiteApiBaseUrl}/api/account/progress`, {
    ...accountRequest(token, 'POST'),
    body: JSON.stringify({
      entries: entries.map(({ revision: _revision, ...entry }) => entry)
    })
  })
}

/** A preference on the account; `revision` comes in answers only. */
export interface AccountPreference {
  scope: string
  data: Record<string, unknown>
  changedAt: string
  revision?: number
}

/** Preferences that changed on the account after a revision this device has. */
export async function listAccountPreferences(
  token: string,
  after: number
): Promise<{ preferences: AccountPreference[]; revision: number; more: boolean }> {
  const answer = await requestJson<{
    preferences: AccountPreference[]
    revision: number
    more: boolean
  }>(`${websiteApiBaseUrl}/api/account/preferences?after=${after}`, accountRequest(token, 'GET'))
  return {
    preferences: Array.isArray(answer.preferences) ? answer.preferences : [],
    revision: Number(answer.revision) || after,
    more: Boolean(answer.more)
  }
}

/** Sends preferences changed here; for each scope the latest change wins on the account. */
export async function saveAccountPreferences(
  token: string,
  entries: AccountPreference[]
): Promise<void> {
  await requestJson(`${websiteApiBaseUrl}/api/account/preferences`, {
    ...accountRequest(token, 'POST'),
    body: JSON.stringify({
      entries: entries.map(({ revision: _revision, ...entry }) => entry)
    })
  })
}
