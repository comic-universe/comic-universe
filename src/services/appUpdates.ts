import { invoke, isTauri } from '@tauri-apps/api/core'
import { useQuery } from '@tanstack/react-query'

/** A release on GitHub, as the native update check reports it (src-tauri/src/updates.rs). */
export interface ReleaseInfo {
  version: string
  tag: string
  newer: boolean
  notes: string
  /** It has an installer for this system. */
  installer: boolean
}

const SIX_HOURS = 6 * 60 * 60 * 1000
const DISMISSED_KEY = 'cu.updates.dismissedTag'

export const appUpdatesQueryKey = ['app', 'release'] as const

/** null: nothing published yet (or not running in the app, e.g. the Vite dev server in a browser). */
export const checkRelease = async (): Promise<ReleaseInfo | null> =>
  isTauri() ? invoke<ReleaseInfo | null>('check_release') : null

/** The release's page on GitHub, in the browser. */
export const openRelease = (tag: string) => invoke<void>('open_release', { tag })
/** Has the browser download the release's installer for this system. */
export const downloadRelease = (tag: string) => invoke<void>('download_release', { tag })
/** The website's account page, in the browser. */
export const openAccountPage = () => invoke<void>('open_account_page')

export const getAppVersion = async (): Promise<string> =>
  isTauri() ? invoke<string>('get_app_version') : 'dev'

export const getDismissedReleaseTag = () => window.localStorage.getItem(DISMISSED_KEY)
export const dismissReleaseTag = (tag: string) => window.localStorage.setItem(DISMISSED_KEY, tag)

/** The newest release, checked at start and every six hours. A failed check never gets in the way. */
export function useReleaseQuery() {
  return useQuery({
    queryKey: appUpdatesQueryKey,
    queryFn: checkRelease,
    staleTime: SIX_HOURS,
    refetchInterval: SIX_HOURS,
    refetchOnWindowFocus: false,
    retry: 1
  })
}

export function useAppVersionQuery() {
  return useQuery({ queryKey: ['app', 'version'], queryFn: getAppVersion, staleTime: Infinity })
}
