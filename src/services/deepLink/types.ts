export interface PluginDeepLinkPayload {
  endpoint: string
  metadataEndpoint?: string
  name?: string
  tag?: string
}

export interface PluginSourceMetadata {
  id: string
  name: string
  languageCodes?: string[]
  isDefault?: boolean
}

/**
 * Declares that the plugin's source site must be accessed from a real browser
 * session (e.g. it is behind a Cloudflare challenge). The app keeps a hidden
 * webview on `origin` and runs plugin operations there using `script`.
 */
export interface PluginBrowserSessionConfig {
  /** https origin of the source site, e.g. `https://example.org`. */
  origin: string
  /** Script URL, absolute or relative to the plugin endpoint. */
  script: string
  /** Optional name shown in the verification window. */
  title?: string
}

export interface PluginFeatureFlags {
  onDemandPageList?: boolean
  browserSession?: PluginBrowserSessionConfig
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

export interface ComicImportPayload {
  comic: Record<string, unknown>
  chapters: Array<Record<string, unknown>>
}

export interface ComicImportResult {
  comicId: string
  comicName: string
  chaptersImported: number
  chaptersSkipped: number
}

export type DeepLinkProcessResult =
  | {
      kind: 'plugin'
      name: string
      endpoint: string
    }
  | {
      kind: 'comic'
      result: ComicImportResult
    }
