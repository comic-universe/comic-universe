import { invoke, isTauri } from '@tauri-apps/api/core'
import { useQuery } from '@tanstack/react-query'
// Not from 'stores': other stores import the services.
import { useSettingsStore } from 'stores/SettingsStore'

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

/** `betas` null: as the installed version. Answers null: nothing published yet (or not running in the app, e.g. the Vite dev server in a browser). */
export const checkRelease = async (betas: boolean | null): Promise<ReleaseInfo | null> =>
  isTauri() ? invoke<ReleaseInfo | null>('check_release', { betas }) : null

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
  const betas = useSettingsStore((state) => state.betaUpdates)
  return useQuery({
    queryKey: [...appUpdatesQueryKey, betas],
    queryFn: () => checkRelease(betas),
    staleTime: SIX_HOURS,
    refetchInterval: SIX_HOURS,
    refetchOnWindowFocus: false,
    retry: 1
  })
}

/**
 * Whether `version` comes before `minimum`: by number, then a beta before its release and before
 * later betas. A development build counts as the newest of its number.
 */
export const isOlderVersion = (version: string, minimum: string): boolean => {
  const rank = (value: string): number[] | null => {
    const match = /^(\d+)\.(\d+)\.(\d+)(?:-beta\.(\d+)|-dev)?$/.exec(value)
    if (!match) return null
    const [, major, minor, patch, beta] = match
    return [Number(major), Number(minor), Number(patch), beta ? Number(beta) : Infinity]
  }
  const own = rank(version)
  const needed = rank(minimum)
  if (!own || !needed) return false
  const different = own.findIndex((part, index) => part !== needed[index])
  return different >= 0 && own[different] < needed[different]
}

export function useAppVersionQuery() {
  return useQuery({ queryKey: ['app', 'version'], queryFn: getAppVersion, staleTime: Infinity })
}

/** Whether this device is offered betas: the user's choice or, until then, whether it runs one. */
export function useBetaUpdates(): boolean {
  const chosen = useSettingsStore((state) => state.betaUpdates)
  const version = useAppVersionQuery().data
  return chosen ?? Boolean(version?.includes('-'))
}
