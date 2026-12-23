import type { PluginFeatureFlags } from './deepLink/types'

export const normalizePluginFeatures = (input: unknown): PluginFeatureFlags => {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return {}
  }

  const record = input as Record<string, unknown>
  const onDemandPageList = record.onDemandPageList
  const files = record.files

  return {
    onDemandPageList: typeof onDemandPageList === 'boolean' ? onDemandPageList : undefined,
    files: typeof files === 'boolean' ? files : undefined
  }
}

/** Chapters come as files the app downloads (getFiles), read while they arrive. */
export const givesFiles = (input: unknown): boolean => normalizePluginFeatures(input).files === true

export const supportsOnDemandPageList = (input: unknown): boolean | undefined =>
  normalizePluginFeatures(input).onDemandPageList
