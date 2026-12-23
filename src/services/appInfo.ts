import { invoke, isTauri } from '@tauri-apps/api/core'
import { useQuery } from '@tanstack/react-query'

/** What the app runs on (src-tauri/src/about.rs), for the About tab and bug reports. */
export interface AppInfo {
  version: string
  os: string
  arch: string
  tauri: string
  webview: string | null
}

/** Pages the app can open; the addresses are in about.rs, so the web view can't pick others. */
export type AppLink =
  | 'website'
  | 'source'
  | 'releases'
  | 'issues'
  | 'discord'
  | 'sponsor'
  | 'license'
  | 'contributors'
  | 'thirdParty'
  | 'contentPolicy'
  | 'privacy'

export const openAppLink = (link: AppLink) => invoke<void>('open_app_link', { link })
/** A plugin's setup page, in the browser. Rust opens it only on the plugin's own site. */
export const openPluginSetup = (endpoint: string, url: string) =>
  invoke<void>('open_plugin_setup', { endpoint, url })

export const useAppInfoQuery = () =>
  useQuery({
    queryKey: ['app', 'info'],
    queryFn: async (): Promise<AppInfo | null> => (isTauri() ? invoke<AppInfo>('get_app_info') : null),
    staleTime: Infinity
  })
