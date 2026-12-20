export interface PluginSourceMetadata {
  id: string
  name: string
  languageCodes?: string[]
  isDefault?: boolean
}

export interface PluginFeatureFlags {
  onDemandPageList?: boolean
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
}

export type DeepLinkProcessResult = { kind: 'plugin-install'; address: string }
