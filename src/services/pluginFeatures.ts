import type { PluginBrowserSessionConfig, PluginFeatureFlags } from './deepLink/types'

const normalizeBrowserSession = (input: unknown): PluginBrowserSessionConfig | undefined => {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return undefined
  const record = input as Record<string, unknown>
  const origin = typeof record.origin === 'string' ? record.origin.trim() : ''
  const script = typeof record.script === 'string' ? record.script.trim() : ''
  if (!origin || !script) return undefined

  try {
    if (new URL(origin).protocol !== 'https:') return undefined
  } catch {
    return undefined
  }

  return {
    origin,
    script,
    title: typeof record.title === 'string' && record.title.trim() ? record.title.trim() : undefined
  }
}

export const normalizePluginFeatures = (input: unknown): PluginFeatureFlags => {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return {}
  }

  const record = input as Record<string, unknown>
  const onDemandPageList = record.onDemandPageList
  const browserSession = normalizeBrowserSession(record.browserSession)

  return {
    onDemandPageList: typeof onDemandPageList === 'boolean' ? onDemandPageList : undefined,
    ...(browserSession ? { browserSession } : {})
  }
}

export const supportsOnDemandPageList = (input: unknown): boolean | undefined =>
  normalizePluginFeatures(input).onDemandPageList
