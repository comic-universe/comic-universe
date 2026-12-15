import { invoke, isTauri } from '@tauri-apps/api/core'
import type { PluginBrowserSessionConfig } from './deepLink/types'
import { normalizePluginFeatures } from './pluginFeatures'

/**
 * Single entry point for calling plugin operations.
 *
 * Regular plugins are plain HTTP APIs (`POST <endpoint>/<operation>`).
 * Plugins that declare `features.browserSession` instead run their operations
 * inside a hidden webview on the source site (see `browser_session.rs`), so
 * sites behind Cloudflare challenges work with the user's own session.
 */

interface PluginTransportInfo {
  key: string
  title?: string
  browserSession?: PluginBrowserSessionConfig
}

const HTTP_TIMEOUT_MS = 30_000
// Browser-session calls may wait for the user to pass a verification.
const BROWSER_SESSION_TIMEOUT_MS = 8 * 60_000

const transports = new Map<string, PluginTransportInfo>()
const scriptCache = new Map<string, Promise<string>>()

const normalizeBaseUrl = (value: string): string => value.trim().replace(/\/+$/, '')

const withTimeout = async <T>(promise: Promise<T>, timeoutMs: number): Promise<T> =>
  await Promise.race([
    promise,
    new Promise<T>((_, reject) => {
      window.setTimeout(() => reject(new Error('Plugin request timed out')), timeoutMs)
    })
  ])

/** Remembers how to reach a plugin; call whenever plugin records are loaded. */
export const registerPluginTransport = (
  endpoint: string,
  plugin: { tag?: string; name?: string; features?: unknown }
): void => {
  const base = normalizeBaseUrl(endpoint)
  if (!base) return
  const features = normalizePluginFeatures(plugin.features)
  transports.set(base, {
    key: plugin.tag || base,
    title: features.browserSession?.title || plugin.name,
    browserSession: features.browserSession
  })
}

export const usesBrowserSession = (endpoint: string): boolean =>
  Boolean(transports.get(normalizeBaseUrl(endpoint))?.browserSession)

const resolveScriptUrl = (endpoint: string, script: string): string =>
  new URL(script, `${normalizeBaseUrl(endpoint)}/`).toString()

const loadScript = (url: string): Promise<string> => {
  const cached = scriptCache.get(url)
  if (cached) return cached

  const promise = (async () => {
    const response = await withTimeout(fetch(url, { cache: 'no-cache' }), HTTP_TIMEOUT_MS)
    if (!response.ok) throw new Error(`Failed to load plugin session script (${response.status})`)
    return await response.text()
  })()
  scriptCache.set(url, promise)
  promise.catch(() => scriptCache.delete(url))
  return promise
}

const parseInvokeError = (error: unknown): Error => {
  if (error instanceof Error) return error
  if (typeof error === 'string') {
    try {
      const parsed = JSON.parse(error) as { message?: string; reason?: string }
      if (parsed?.message) return new Error(parsed.reason ? `${parsed.message} (${parsed.reason})` : parsed.message)
    } catch {
      // plain string error
    }
    return new Error(error)
  }
  return new Error('Plugin browser session failed')
}

export const callPlugin = async <T>(
  endpoint: string,
  operation: string,
  body: Record<string, unknown>
): Promise<T> => {
  const base = normalizeBaseUrl(endpoint)
  const transport = transports.get(base)

  if (transport?.browserSession) {
    if (!isTauri()) {
      throw new Error('This source needs the desktop app (browser session required)')
    }
    const script = await loadScript(resolveScriptUrl(base, transport.browserSession.script))
    try {
      return await withTimeout(
        invoke<T>('browser_session_call', {
          request: {
            key: transport.key,
            title: transport.title,
            origin: transport.browserSession.origin,
            script,
            operation,
            payload: body
          }
        }),
        BROWSER_SESSION_TIMEOUT_MS
      )
    } catch (error) {
      throw parseInvokeError(error)
    }
  }

  const response = await withTimeout(
    fetch(`${base}/${operation}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    }),
    HTTP_TIMEOUT_MS
  )

  if (!response.ok) {
    throw new Error(`Plugin request failed (${response.status}) at ${operation}`)
  }
  return (await response.json()) as T
}
