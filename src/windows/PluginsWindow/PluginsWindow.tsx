import { FC, FormEvent, useEffect, useMemo, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { Loader2, Plus, Trash2, X } from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from 'components/ui/badge'
import { Button } from 'components/ui/button'
import { Input } from 'components/ui/input'
import { dbDelete, dbUpsert, useDbListQuery, type DbRecord } from 'services'
import { installPluginFromDeepLink, normalizeBaseUrl } from 'services/deepLink'
import { cn } from 'utils'
import { listInstalledPlugins, type PluginRecordData } from '../SearchContentWindow/pluginApi'

/** Seeded by the backend on every launch (`seed_default_plugins`): removing them would not stick. */
const BUILT_IN_PLUGIN_IDS = new Set(['plugin:anilist', 'plugin:mangadex'])

export interface PluginsWindowProps extends Record<string, unknown> {
  closeSelf?: () => void
  /** Endpoint of a plugin to scroll to and highlight, e.g. right after a deep-link install. */
  highlightEndpoint?: string
}

const findPluginEndpoint = async (input: string): Promise<string | null> => {
  const base = normalizeBaseUrl(input.trim())
  // Plugin sites serve their API under /api; accept either the site or the API URL.
  const candidates = base.endsWith('/api') ? [base] : [base, `${base}/api`]
  for (const candidate of candidates) {
    try {
      const response = await fetch(`${candidate}/metadata`, { headers: { Accept: 'application/json' } })
      if (response.ok && (response.headers.get('content-type') || '').includes('json')) return candidate
    } catch {
      // try the next candidate
    }
  }
  return null
}

export const PluginsWindow: FC<PluginsWindowProps> = ({ closeSelf, highlightEndpoint }) => {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const pluginsQuery = useDbListQuery<PluginRecordData>('plugins', 500, 0)
  const [busyIds, setBusyIds] = useState<Set<string>>(new Set())
  const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(null)
  const [newPluginUrl, setNewPluginUrl] = useState('')
  const [isAdding, setIsAdding] = useState(false)
  const [highlighted, setHighlighted] = useState(highlightEndpoint ? normalizeBaseUrl(highlightEndpoint) : null)
  const rowRefs = useRef(new Map<string, HTMLLIElement>())

  useEffect(() => {
    if (highlightEndpoint) setHighlighted(normalizeBaseUrl(highlightEndpoint))
  }, [highlightEndpoint])

  const recordsById = useMemo(
    () => new Map((pluginsQuery.data ?? []).map((record) => [record.id, record])),
    [pluginsQuery.data]
  )
  const plugins = useMemo(() => listInstalledPlugins(pluginsQuery.data ?? []), [pluginsQuery.data])

  useEffect(() => {
    if (!highlighted) return
    const plugin = plugins.find((entry) => normalizeBaseUrl(entry.endpoint) === highlighted)
    if (!plugin) return
    rowRefs.current.get(plugin.id)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
    const timer = window.setTimeout(() => setHighlighted(null), 2500)
    return () => window.clearTimeout(timer)
  }, [highlighted, plugins])

  const refreshPlugins = () => queryClient.invalidateQueries({ queryKey: ['rest', 'db', 'list', 'plugins'] })

  const withBusy = async (id: string, action: () => Promise<unknown>) => {
    setBusyIds((current) => new Set(current).add(id))
    try {
      await action()
      await refreshPlugins()
    } catch (error) {
      toast.error(t('plugins.errors.actionFailed'), {
        description: error instanceof Error ? error.message : undefined
      })
    } finally {
      setBusyIds((current) => {
        const next = new Set(current)
        next.delete(id)
        return next
      })
    }
  }

  const toggleEnabled = (record: DbRecord<PluginRecordData>) =>
    withBusy(record.id, () =>
      dbUpsert('plugins', { ...record.data, enabled: record.data.enabled === false }, record.id)
    )

  const removePlugin = (id: string) => {
    setConfirmRemoveId(null)
    return withBusy(id, () => dbDelete('plugins', id))
  }

  const addPlugin = async (event: FormEvent) => {
    event.preventDefault()
    if (!newPluginUrl.trim() || isAdding) return
    setIsAdding(true)
    try {
      const endpoint = await findPluginEndpoint(newPluginUrl)
      if (!endpoint) {
        toast.error(t('plugins.add.notFound'))
        return
      }
      const result = await installPluginFromDeepLink({ endpoint })
      await refreshPlugins()
      setNewPluginUrl('')
      setHighlighted(normalizeBaseUrl(result.endpoint))
      toast.success(t('plugins.add.success', { name: result.name }))
    } catch (error) {
      toast.error(t('plugins.errors.actionFailed'), {
        description: error instanceof Error ? error.message : undefined
      })
    } finally {
      setIsAdding(false)
    }
  }

  return (
    <div className="relative flex min-h-full flex-col bg-background pt-[var(--cu-safe-top,0px)]">
      <header className="flex items-center gap-3 border-b border-border/50 px-4 py-3 sm:px-6">
        <div className="min-w-0 flex-1">
          <h2 className="text-lg font-medium">{t('plugins.title')}</h2>
          <p className="text-xs text-muted-foreground">{t('plugins.subtitle')}</p>
        </div>
        <Button
          type="button"
          variant="destructive"
          size="icon-sm"
          className="h-8 w-8 shrink-0 rounded-full pointer-coarse:size-10"
          onClick={() => closeSelf?.()}
          aria-label={t('plugins.close')}
        >
          <X className="size-4" />
        </Button>
      </header>

      <form onSubmit={addPlugin} className="flex gap-2 border-b border-border/50 px-4 py-3 sm:px-6">
        <Input
          type="url"
          inputMode="url"
          value={newPluginUrl}
          onChange={(event) => setNewPluginUrl(event.target.value)}
          placeholder={t('plugins.add.placeholder')}
          aria-label={t('plugins.add.placeholder')}
          className="h-10 min-w-0 flex-1 pointer-coarse:h-11"
        />
        <Button
          type="submit"
          className="h-10 shrink-0 gap-1.5 pointer-coarse:h-11"
          disabled={isAdding || !newPluginUrl.trim()}
        >
          {isAdding ? <Loader2 className="size-4 animate-spin" /> : <Plus className="size-4" />}
          {t('plugins.add.button')}
        </Button>
      </form>

      <ul className="flex-1 divide-y divide-border/40">
        {pluginsQuery.isLoading ? (
          <li className="px-6 py-8 text-center text-sm text-muted-foreground">{t('plugins.loading')}</li>
        ) : plugins.length === 0 ? (
          <li className="px-6 py-8 text-center text-sm text-muted-foreground">{t('plugins.empty')}</li>
        ) : (
          plugins.map((plugin) => {
            const record = recordsById.get(plugin.id)
            const version = typeof record?.data.version === 'string' ? record.data.version : null
            const isBuiltIn = BUILT_IN_PLUGIN_IDS.has(plugin.id)
            const isBusy = busyIds.has(plugin.id)
            const isHighlighted = highlighted !== null && normalizeBaseUrl(plugin.endpoint) === highlighted
            return (
              <li
                key={plugin.id}
                ref={(node) => {
                  if (node) rowRefs.current.set(plugin.id, node)
                  else rowRefs.current.delete(plugin.id)
                }}
                className={cn(
                  'flex items-start gap-3 px-4 py-3 transition-colors duration-700 sm:px-6',
                  isHighlighted && 'bg-yellow-400/15',
                  !plugin.enabled && 'opacity-60'
                )}
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="truncate font-medium">{plugin.name}</span>
                    {version ? <span className="text-xs text-muted-foreground">v{version}</span> : null}
                    {isBuiltIn ? (
                      <Badge variant="outline" className="px-1.5 py-0 text-[10px]">
                        {t('plugins.builtIn')}
                      </Badge>
                    ) : null}
                  </div>
                  <p className="truncate text-xs text-muted-foreground">{plugin.endpoint}</p>
                  <div className="mt-1.5 flex flex-wrap gap-1">
                    {plugin.providesMetadata ? (
                      <Badge variant="secondary" className="px-1.5 py-0 text-[10px]">
                        {t('plugins.capabilities.metadata')}
                      </Badge>
                    ) : null}
                    {plugin.providesContent ? (
                      <Badge variant="secondary" className="px-1.5 py-0 text-[10px]">
                        {t('plugins.capabilities.content')}
                      </Badge>
                    ) : null}
                    {plugin.languageCodes.length ? (
                      <Badge variant="outline" className="px-1.5 py-0 text-[10px]">
                        {t('plugins.languages', { count: plugin.languageCodes.length })}
                      </Badge>
                    ) : null}
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-1">
                  {isBusy ? <Loader2 className="size-4 animate-spin text-muted-foreground" /> : null}
                  {record ? (
                    <button
                      type="button"
                      role="switch"
                      aria-checked={plugin.enabled}
                      aria-label={t(plugin.enabled ? 'plugins.disable' : 'plugins.enable', { name: plugin.name })}
                      disabled={isBusy}
                      onClick={() => void toggleEnabled(record)}
                      className="grid h-10 w-12 place-items-center disabled:opacity-50 pointer-coarse:h-11"
                    >
                      <span
                        className={cn(
                          'relative block h-5 w-9 rounded-full transition-colors',
                          plugin.enabled ? 'bg-yellow-400' : 'bg-foreground/25'
                        )}
                      >
                        <span
                          className={cn(
                            'absolute left-0 top-0.5 size-4 rounded-full bg-white shadow transition-transform',
                            plugin.enabled ? 'translate-x-4.5' : 'translate-x-0.5'
                          )}
                        />
                      </span>
                    </button>
                  ) : null}
                  {isBuiltIn ? null : confirmRemoveId === plugin.id ? (
                    <Button
                      type="button"
                      variant="destructive"
                      size="sm"
                      className="h-9 pointer-coarse:h-10"
                      disabled={isBusy}
                      onClick={() => void removePlugin(plugin.id)}
                      onBlur={() => setConfirmRemoveId(null)}
                      autoFocus
                    >
                      {t('plugins.confirmRemove')}
                    </Button>
                  ) : (
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      className="h-9 w-9 text-muted-foreground hover:text-destructive pointer-coarse:size-10"
                      disabled={isBusy}
                      onClick={() => setConfirmRemoveId(plugin.id)}
                      aria-label={t('plugins.remove', { name: plugin.name })}
                    >
                      <Trash2 className="size-4" />
                    </Button>
                  )}
                </div>
              </li>
            )
          })
        )}
      </ul>
    </div>
  )
}
