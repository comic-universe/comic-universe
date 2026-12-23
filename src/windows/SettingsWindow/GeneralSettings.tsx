import { FC } from 'react'
import { useTranslation } from 'react-i18next'
import i18n, { systemLanguage } from 'i18n'
import { type AppLanguage, type OpenTo, useSettingsStore } from 'stores'
import { OptionGroup } from './OptionGroup'
import { SettingRow } from './SettingRow'
import { SettingsSection } from './SettingsSection'
import { WallpaperPicker } from './WallpaperPicker'

/** Languages by their own names, so anyone can find theirs. */
const LANGUAGE_NAMES: Record<Exclude<AppLanguage, 'auto'>, string> = {
  en: 'English',
  es: 'Español',
  'pt-BR': 'Português (Brasil)',
  'pt-PT': 'Português (Portugal)'
}

export const GeneralSettings: FC = () => {
  const { t } = useTranslation()
  const language = useSettingsStore((state) => state.language)
  const setLanguage = useSettingsStore((state) => state.setLanguage)

  const openTo = useSettingsStore((state) => state.openTo)
  const setOpenTo = useSettingsStore((state) => state.setOpenTo)

  const chooseLanguage = (next: AppLanguage) => {
    setLanguage(next)
    void i18n.changeLanguage(next === 'auto' ? systemLanguage() : next)
  }

  return (
    <SettingsSection title={t('settings.general.title')} lead={t('settings.general.lead')}>
      <SettingRow
        label={t('settings.general.language')}
        description={t('settings.general.languageDescription')}
      >
        <OptionGroup<AppLanguage>
          label={t('settings.general.language')}
          value={language}
          onChange={chooseLanguage}
          options={[
            { value: 'auto', label: t('settings.general.languageAuto') },
            ...(Object.keys(LANGUAGE_NAMES) as Exclude<AppLanguage, 'auto'>[]).map((code) => ({
              value: code,
              label: LANGUAGE_NAMES[code]
            }))
          ]}
        />
      </SettingRow>
      <SettingRow label={t('settings.general.openTo')} description={t('settings.general.openToDescription')}>
        <OptionGroup<OpenTo>
          label={t('settings.general.openTo')}
          value={openTo}
          onChange={setOpenTo}
          options={[
            { value: 'library', label: t('settings.general.openToLibrary') },
            { value: 'lastRead', label: t('settings.general.openToLastRead') },
            { value: 'first', label: t('settings.general.openToFirst') }
          ]}
        />
      </SettingRow>
      <WallpaperPicker />
    </SettingsSection>
  )
}
