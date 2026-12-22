import { useCallback } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { dbUpsert, restQueryKeys, useDbFindQuery } from 'services'

/** The app_state record (and its scopeId) of the default reading settings; synced as `reading`. */
export const READING_DEFAULTS_ID = 'reading-preferences'

export interface ReadingDefaults {
  readingMode: 'horizontal' | 'vertical'
  readingDirection: 'ltr' | 'rtl'
  doublePageSpread: boolean
}

type ReadingDefaultsData = Partial<ReadingDefaults> & Record<string, unknown>

const queryKey = restQueryKeys.dbFind('app_state', 'scopeId', READING_DEFAULTS_ID, 1)

/** Reads stored defaults, filling in the app's own for anything unset or unknown. */
export const readingDefaultsOf = (data?: ReadingDefaultsData | null): ReadingDefaults => ({
  readingMode: data?.readingMode === 'vertical' ? 'vertical' : 'horizontal',
  readingDirection: data?.readingDirection === 'rtl' ? 'rtl' : 'ltr',
  doublePageSpread: data?.doublePageSpread === true
})

/**
 * How comics are read unless a comic has its own settings (changing the mode in the reader saves
 * that comic's). Saved through the preferences sync, so every device gets them.
 */
export function useReadingDefaults() {
  const queryClient = useQueryClient()
  const query = useDbFindQuery<ReadingDefaultsData>('app_state', 'scopeId', READING_DEFAULTS_ID, 1)
  const defaults = readingDefaultsOf(query.data?.[0]?.data)

  const save = useCallback(
    async (changes: Partial<ReadingDefaults>) => {
      await dbUpsert('app_state', { scopeId: READING_DEFAULTS_ID, ...changes }, READING_DEFAULTS_ID)
      await queryClient.invalidateQueries({ queryKey })
    },
    [queryClient]
  )

  return { defaults, loaded: query.isSuccess, save }
}
