import { FC } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { Loader2, RefreshCw } from 'lucide-react'
import { Button } from 'components/ui/button'
import { runNewChaptersCheck } from 'services/newChapters'
import {
  type LibraryView,
  NEW_CHAPTER_INTERVALS,
  type NewChapterInterval,
  useNewChaptersStore,
  useSettingsStore
} from 'stores'
import { relativeTime } from 'utils'
import { OnOffRow } from './OnOffRow'
import { OptionGroup } from './OptionGroup'
import { SettingRow } from './SettingRow'
import { SettingsSection } from './SettingsSection'

/** How the library shows, and when it looks for new chapters. */
export const LibrarySettings: FC = () => {
  const { t, i18n } = useTranslation()
  const queryClient = useQueryClient()
  const everyHours = useSettingsStore((state) => state.newChaptersEveryHours)
  const setEveryHours = useSettingsStore((state) => state.setNewChaptersEveryHours)
  const onOpen = useSettingsStore((state) => state.newChaptersOnOpen)
  const setOnOpen = useSettingsStore((state) => state.setNewChaptersOnOpen)
  const view = useSettingsStore((state) => state.libraryView)
  const setView = useSettingsStore((state) => state.setLibraryView)
  const checking = useNewChaptersStore((state) => state.checking)
  const checkedAt = useNewChaptersStore((state) => state.checkedAt)

  return (
    <SettingsSection title={t('settings.library.title')} lead={t('settings.library.lead')}>
      <SettingRow label={t('settings.library.view')} description={t('settings.library.viewDescription')}>
        <OptionGroup<LibraryView>
          label={t('settings.library.view')}
          value={view}
          onChange={setView}
          options={[
            { value: 'list', label: t('settings.library.viewList') },
            { value: 'catalog', label: t('settings.library.viewCatalog') }
          ]}
        />
      </SettingRow>
      <SettingRow
        label={t('settings.library.newChapters')}
        description={t('settings.library.newChaptersDescription')}
      >
        <OptionGroup<NewChapterInterval>
          label={t('settings.library.newChapters')}
          value={everyHours}
          onChange={setEveryHours}
          options={NEW_CHAPTER_INTERVALS.map((hours) => ({
            value: hours,
            label: hours === 0 ? t('settings.common.never') : t('settings.common.everyHours', { count: hours })
          }))}
        />
      </SettingRow>
      <OnOffRow
        label={t('settings.library.onOpen')}
        description={t('settings.library.onOpenDescription')}
        value={onOpen}
        onChange={setOnOpen}
      />
      <SettingRow
        label={t('settings.library.checkNow')}
        description={
          checking
            ? t('settings.library.checking')
            : checkedAt
              ? t('settings.library.lastChecked', { when: relativeTime(checkedAt, i18n.language) })
              : t('settings.library.neverChecked')
        }
      >
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="pointer-coarse:h-10"
          disabled={checking}
          onClick={() => void runNewChaptersCheck(queryClient, { everyHours, force: true })}
        >
          {checking ? <Loader2 className="size-4 animate-spin" /> : <RefreshCw className="size-4" />}
          {t('settings.library.checkNowButton')}
        </Button>
      </SettingRow>
    </SettingsSection>
  )
}
