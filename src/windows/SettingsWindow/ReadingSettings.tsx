import { FC } from 'react'
import { useTranslation } from 'react-i18next'
import { type ReadingDefaults, useReadingDefaults } from 'hooks'
import { OptionGroup } from './OptionGroup'
import { SettingRow } from './SettingRow'
import { SettingsSection } from './SettingsSection'

/** How comics open unless a comic has its own settings. Synced with the account. */
export const ReadingSettings: FC = () => {
  const { t } = useTranslation()
  const { defaults, loaded, save } = useReadingDefaults()

  return (
    <SettingsSection title={t('settings.reading.title')} lead={t('settings.reading.lead')}>
      <SettingRow
        label={t('settings.reading.mode')}
        description={t('settings.reading.modeDescription')}
      >
        <OptionGroup<ReadingDefaults['readingMode']>
          label={t('settings.reading.mode')}
          value={defaults.readingMode}
          disabled={!loaded}
          onChange={(readingMode) => void save({ readingMode })}
          options={[
            { value: 'horizontal', label: t('settings.reading.horizontal') },
            { value: 'vertical', label: t('settings.reading.vertical') }
          ]}
        />
      </SettingRow>
      <SettingRow
        label={t('settings.reading.direction')}
        description={t('settings.reading.directionDescription')}
      >
        <OptionGroup<ReadingDefaults['readingDirection']>
          label={t('settings.reading.direction')}
          value={defaults.readingDirection}
          disabled={!loaded}
          onChange={(readingDirection) => void save({ readingDirection })}
          options={[
            { value: 'ltr', label: t('settings.reading.ltr') },
            { value: 'rtl', label: t('settings.reading.rtl') }
          ]}
        />
      </SettingRow>
      <SettingRow
        label={t('settings.reading.doublePage')}
        description={t('settings.reading.doublePageDescription')}
      >
        <OptionGroup<'on' | 'off'>
          label={t('settings.reading.doublePage')}
          value={defaults.doublePageSpread ? 'on' : 'off'}
          disabled={!loaded}
          onChange={(value) => void save({ doublePageSpread: value === 'on' })}
          options={[
            { value: 'off', label: t('settings.common.off') },
            { value: 'on', label: t('settings.common.on') }
          ]}
        />
      </SettingRow>
    </SettingsSection>
  )
}
