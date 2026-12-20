export const SUPPORTED_DEEP_LINK_PROTOCOLS = new Set(['comic-universe:', 'comic-universe-tauri:'])

export const normalizeBaseUrl = (value: string): string => value.replace(/\/+$/, '')

export const normalizePluginTag = (value?: string): string | undefined => {
  if (!value) return undefined
  const next = value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9-_]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
  return next.length > 0 ? next : undefined
}
