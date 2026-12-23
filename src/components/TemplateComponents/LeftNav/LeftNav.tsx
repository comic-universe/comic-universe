import { useOpenWindow } from '@pablovsouza/react-window-manager'
import { BgBox, IconTooltipButton } from 'components'
import { Button } from 'components/ui/button'
import { LayoutGrid, Search } from 'lucide-react'
import { ComponentProps, FC } from 'react'
import { useTranslation } from 'react-i18next'
import { useLibraryNavigation } from 'hooks'
import { useSettingsStore } from 'stores'
import { cn } from 'utils'

interface LeftNavProps extends ComponentProps<'div'> {
  onNavigate?: () => void
}

export const LeftNav: FC<LeftNavProps> = ({ className, onNavigate, ...props }) => {
  const { t } = useTranslation()
  const openWindow = useOpenWindow()
  const setLibraryView = useSettingsStore((state) => state.setLibraryView)
  const { openLibrary } = useLibraryNavigation()

  return (
    <BgBox
      className={cn('flex h-14 items-center justify-between gap-1 px-3 sm:px-4', className)}
      {...props}
    >
      <Button
        type="button"
        variant="ghost"
        className="h-9 min-w-0 flex-1 justify-start gap-2 rounded-sm bg-background px-2 text-sm text-muted-foreground hover:bg-accent/50"
        onClick={() => {
          openWindow({ component: 'SearchContentWindow' })
          onNavigate?.()
        }}
      >
        <Search className="size-4" />
        {t('leftNav.library')}
      </Button>
      <IconTooltipButton
        label={t('library.catalog.showAsCatalog')}
        icon={<LayoutGrid className="size-4" />}
        onClick={() => {
          setLibraryView('catalog')
          openLibrary()
          onNavigate?.()
        }}
      />
    </BgBox>
  )
}
