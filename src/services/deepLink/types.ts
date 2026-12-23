export interface PluginSourceMetadata {
  id: string
  name: string
  languageCodes?: string[]
  isDefault?: boolean
}

export interface PluginFeatureFlags {
  onDemandPageList?: boolean
  /** Chapters come as files (getFiles: a link or a torrent), not as page addresses. */
  files?: boolean
}

export interface PluginMetadataResponse {
  name?: string
  tag?: string
  version?: string
  contentTypes?: string[]
  languageCodes?: string[]
  capabilities?: string[] | { metadata?: boolean; content?: boolean }
  features?: PluginFeatureFlags
  sources?: PluginSourceMetadata[]
  /** The plugin's page where people give it their settings (API keys, logins…). */
  setup?: { url?: string; required?: boolean }
}

/** `config`: settings the plugin's setup page put in the link, kept on this device only. */
export type DeepLinkProcessResult = { kind: 'plugin-install'; address: string; config?: string }
