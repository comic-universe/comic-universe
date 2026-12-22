import { FC } from 'react'
import { useTranslation } from 'react-i18next'
import { OptionGroup } from './OptionGroup'
import { SettingRow } from './SettingRow'

/** A setting that is on or off. */
export const OnOffRow: FC<{
  label: string
  description: string
  value: boolean
  onChange: (on: boolean) => void
}> = ({ label, description, value, onChange }) => {
  const { t } = useTranslation()
  return (
    <SettingRow label={label} description={description}>
      <OptionGroup<'on' | 'off'>
        label={label}
        value={value ? 'on' : 'off'}
        onChange={(next) => onChange(next === 'on')}
        options={[
          { value: 'off', label: t('settings.common.off') },
          { value: 'on', label: t('settings.common.on') }
        ]}
      />
    </SettingRow>
  )
}
