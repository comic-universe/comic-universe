import { FC } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, RotateCcw } from 'lucide-react'
import { cn } from 'utils'
import { InstalledPlugin } from './pluginApi'

interface SearchPluginFiltersProps {
  plugins: InstalledPlugin[]
  disabledPluginIds: string[]
  onTogglePlugin: (pluginId: string) => void
  onEnableAll: () => void
}

const chipClassName =
  'inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border px-3 text-xs transition-colors pointer-coarse:h-10 pointer-coarse:px-4 pointer-coarse:text-sm'

/** One toggle chip per plugin; turned-off plugins are skipped by the search. */
export const SearchPluginFilters: FC<SearchPluginFiltersProps> = ({
  plugins,
  disabledPluginIds,
  onTogglePlugin,
  onEnableAll
}) => {
  const { t } = useTranslation()
  const hasDisabled = plugins.some((plugin) => disabledPluginIds.includes(plugin.id))

  return (
    <div className="-mx-3 flex gap-2 overflow-x-auto px-3 pb-1 [scrollbar-width:none] sm:-mx-6 sm:px-6">
      {hasDisabled && (
        <button
          type="button"
          onClick={onEnableAll}
          className={cn(chipClassName, 'border-primary/50 text-primary hover:bg-primary/10')}
        >
          <RotateCcw className="size-3.5" />
          {t('searchContent.plugins.enableAll')}
        </button>
      )}
      {plugins.map((plugin) => {
        const enabled = !disabledPluginIds.includes(plugin.id)
        return (
          <button
            key={plugin.id}
            type="button"
            aria-pressed={enabled}
            onClick={() => onTogglePlugin(plugin.id)}
            className={cn(
              chipClassName,
              enabled
                ? 'border-primary/60 bg-primary/15 text-foreground hover:bg-primary/25'
                : 'border-border text-muted-foreground line-through decoration-muted-foreground/60 hover:bg-accent/40'
            )}
          >
            {enabled && <Check className="size-3.5 text-primary" />}
            {plugin.name}
          </button>
        )
      })}
    </div>
  )
}
