const normalizeBaseUrl = (value: string): string => value.replace(/\/+$/, '')

const defaultWebsiteBaseUrl = 'https://www.comicuniverse.app'

const configuredWebsiteBaseUrl = normalizeBaseUrl(
  import.meta.env.VITE_WEBSITE_API_BASE_URL || defaultWebsiteBaseUrl
)

let websiteApiBaseUrl = configuredWebsiteBaseUrl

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
  try {
    response = await fetch(url, {
      headers: baseHeaders,
      ...init
    })
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    throw new WebsiteRequestError(`Website network error for ${url}: ${detail}`, 0)
  }

  const text = await response.text()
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

export async function websiteAppLogin(
  payload: WebsiteAppLoginRequest
): Promise<WebsiteAppLoginResponse> {
  return requestJson<WebsiteAppLoginResponse>(`${websiteApiBaseUrl}/api/auth/app-login`, {
    method: 'POST',
    body: JSON.stringify(payload)
  })
}

export async function websiteVerifyAppToken(token: string): Promise<WebsiteVerifyTokenResponse> {
  return requestJson<WebsiteVerifyTokenResponse>(`${websiteApiBaseUrl}/api/auth/verify-app-token`, {
    method: 'POST',
    body: JSON.stringify({ token })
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
    body: JSON.stringify(payload)
  })
}

/** A plugin on the signed-in account: only its address, the account being the source of truth. */
export interface AccountPlugin {
  /** `plugin:host[:port]/path`, derived from the address by the website as the app does. */
  id: string
  address: string
  enabled: boolean
  addedAt: string
  updatedAt: string
}

const accountRequest = (token: string, method: string, body?: unknown): RequestInit => ({
  method,
  headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
  body: body === undefined ? undefined : JSON.stringify(body)
})

export async function listAccountPlugins(token: string): Promise<AccountPlugin[]> {
  const { plugins } = await requestJson<{ plugins: AccountPlugin[] }>(
    `${websiteApiBaseUrl}/api/account/plugins`,
    accountRequest(token, 'GET')
  )
  return Array.isArray(plugins) ? plugins : []
}

export async function saveAccountPlugin(
  token: string,
  address: string,
  enabled: boolean
): Promise<AccountPlugin> {
  const { plugin } = await requestJson<{ plugin: AccountPlugin }>(
    `${websiteApiBaseUrl}/api/account/plugins`,
    accountRequest(token, 'POST', { address, enabled })
  )
  return plugin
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
