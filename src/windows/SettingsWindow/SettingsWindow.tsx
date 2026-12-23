import { FC, ReactNode, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { BookOpen, Download, Info, Library, Puzzle, Settings2, UserRound, X } from 'lucide-react'
import { Button } from 'components/ui/button'
import { cn } from 'utils'
import { AboutWindow } from '../AboutWindow'
import { PluginsWindow } from '../PluginsWindow'
import { AccountSettings } from './AccountSettings'
import { DownloadSettings } from './DownloadSettings'
import { GeneralSettings } from './GeneralSettings'
import { LibrarySettings } from './LibrarySettings'
import { ReadingSettings } from './ReadingSettings'

export type SettingsTab = 'general' | 'reading' | 'library' | 'downloads' | 'account' | 'plugins' | 'about'

export interface SettingsWindowProps extends Record<string, unknown> {
  closeSelf?: () => void
  /** The tab to open on. */
  tab?: SettingsTab
  /** With the plugins tab: a plugin to scroll to and highlight (after a deep-link install). */
  highlightEndpoint?: string
}

const TABS: { id: SettingsTab; icon: ReactNode }[] = [
  { id: 'general', icon: <Settings2 className="size-4" /> },
  { id: 'reading', icon: <BookOpen className="size-4" /> },
  { id: 'library', icon: <Library className="size-4" /> },
  { id: 'downloads', icon: <Download className="size-4" /> },
  { id: 'account', icon: <UserRound className="size-4" /> },
  { id: 'plugins', icon: <Puzzle className="size-4" /> },
  { id: 'about', icon: <Info className="size-4" /> }
]

/** Settings, by tab: tabs down the side on wide windows, across the top on narrow ones. */
export const SettingsWindow: FC<SettingsWindowProps> = ({ closeSelf, tab: initialTab, highlightEndpoint }) => {
  const { t } = useTranslation()
  const [tab, setTab] = useState<SettingsTab>(initialTab ?? 'general')

  useEffect(() => {
    if (initialTab) setTab(initialTab)
  }, [initialTab])

  return (
    <div className="absolute inset-0 flex flex-col overflow-hidden bg-background pt-[var(--cu-safe-top,0px)]">
      <header className="flex items-center gap-3 border-b border-border/50 px-4 py-3 sm:px-6">
        <h2 className="min-w-0 flex-1 text-lg font-medium">{t('settings.title')}</h2>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          className="shrink-0 rounded-full pointer-coarse:size-11"
          onClick={() => closeSelf?.()}
          aria-label={t('settings.close')}
        >
          <X className="size-4 pointer-coarse:size-5" />
        </Button>
      </header>
      <div className="flex min-h-0 flex-1 flex-col sm:flex-row">
        <nav
          role="tablist"
          aria-label={t('settings.title')}
          className="flex shrink-0 gap-1 overflow-x-auto [scrollbar-width:none] border-b border-border/50 p-2 sm:w-48 sm:flex-col sm:overflow-visible sm:border-b-0 sm:border-r"
        >
          {TABS.map(({ id, icon }) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              onClick={() => setTab(id)}
              className={cn(
                'flex shrink-0 items-center gap-2 rounded-md px-3 py-2 text-left text-sm transition-colors pointer-coarse:py-2.5',
                tab === id
                  ? 'bg-yellow-400/15 font-medium text-yellow-300'
                  : 'text-muted-foreground hover:bg-foreground/10 hover:text-foreground'
              )}
            >
              {icon}
              {t(`settings.tabs.${id}`)}
            </button>
          ))}
        </nav>
        <div
          role="tabpanel"
          className="min-h-0 flex-1 overflow-y-auto overscroll-none pb-[var(--cu-safe-bottom,0px)]"
        >
          {tab === 'general' && <GeneralSettings />}
          {tab === 'reading' && <ReadingSettings />}
          {tab === 'library' && <LibrarySettings />}
          {tab === 'downloads' && <DownloadSettings />}
          {tab === 'account' && <AccountSettings onSignedOut={closeSelf} />}
          {tab === 'plugins' && <PluginsWindow embedded highlightEndpoint={highlightEndpoint} />}
          {tab === 'about' && <AboutWindow />}
        </div>
      </div>
    </div>
  )
}
