import { FC, useEffect, useRef } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useApiHealthQuery } from 'services'
import { runNewChaptersCheck } from 'services/newChapters'
import { useAccountSyncStore, useNewChaptersStore, useSettingsStore } from 'stores'

/** How often the bridge looks at whether a check is due. */
const LOOK_EVERY_MS = 10 * 60_000
/** Waits after start, so the check doesn't compete with opening the app and the first sync. */
const START_DELAY_MS = 60_000
/** Opening the app again this soon (in hours) doesn't check again. */
const REOPEN_GAP_HOURS = 10 / 60

/**
 * Checks every comic in the library for new chapters when the app opens (Settings:
 * newChaptersOnOpen) and then as often as chosen (newChaptersEveryHours; 0 turns it off), and marks the comics that got
 * some until the user opens them.
 */
export const NewChaptersBridge: FC = () => {
  const queryClient = useQueryClient()
  const apiReady = useApiHealthQuery().isSuccess
  const everyHours = useSettingsStore((state) => state.newChaptersEveryHours)

  // The badges from before show right away; the check comes later.
  useEffect(() => {
    if (apiReady) void useNewChaptersStore.getState().hydrate()
  }, [apiReady])

  // When the app opens, after its first sync: the comics it brought are checked too.
  const opened = useAccountSyncStore((state) => state.openedFor !== null)
  const checkedOnOpen = useRef(false)
  useEffect(() => {
    if (!apiReady || !opened || checkedOnOpen.current) return
    checkedOnOpen.current = true
    if (!useSettingsStore.getState().newChaptersOnOpen) return
    void runNewChaptersCheck(queryClient, { everyHours: REOPEN_GAP_HOURS }).catch((error) =>
      console.warn('[new-chapters]', error)
    )
  }, [apiReady, opened, queryClient])

  useEffect(() => {
    if (!apiReady || everyHours === 0) return
    let stopped = false
    const run = () =>
      void runNewChaptersCheck(queryClient, { everyHours, shouldStop: () => stopped }).catch(
        (error) => console.warn('[new-chapters]', error)
      )

    const first = window.setTimeout(run, START_DELAY_MS)
    const timer = window.setInterval(run, LOOK_EVERY_MS)
    return () => {
      stopped = true
      window.clearTimeout(first)
      window.clearInterval(timer)
    }
  }, [apiReady, everyHours, queryClient])

  return null
}
