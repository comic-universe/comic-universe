import { FC, useEffect, useMemo, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { CloudOff, KeyRound, Loader2, RefreshCw, Trash2, X } from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from 'components/ui/badge'
import { Button } from 'components/ui/button'
import {
  forgetPluginConfig,
  isWebsiteRefusal,
  openPluginSetup,
  restQueryKeys,
  useDbListQuery,
  usePluginConfigStatusQuery,
  WebsiteRequestError,
  type DbRecord,
  type LibraryListItem
} from 'services'
import { normalizeBaseUrl } from 'services/deepLink'
import {
  BUILT_IN_PLUGIN_IDS,
  afterComicsRemoved,
  comicsRemovedWith,
  removePlugin as removePluginEverywhere,
  setPluginEnabled,
  syncPlugins
} from 'services/pluginSync'
import { useAppStore, usePluginSyncStore } from 'stores'
import { cn } from 'utils'
import { listInstalledPlugins, type PluginRecordData } from '../SearchContentWindow/pluginApi'

/** The setup page saved with the plugin (`describePlugin` kept it only on the plugin's own site). */
const setupOf = (value: unknown): { url: string; required: boolean } | null => {
  if (!value || typeof value !== 'object') return null
  const { url, required } = value as { url?: unknown; required?: unknown }
  return typeof url === 'string' && url ? { url, required: required === true } : null
}

export interface PluginsWindowProps extends Record<string, unknown> {
  closeSelf?: () => void
  /** Endpoint of a plugin to scroll to and highlight, e.g. right after a deep-link install. */
  highlightEndpoint?: string
  /** Shown as a Settings tab: no frame or close button of its own. */
  embedded?: boolean
}

export const PluginsWindow: FC<PluginsWindowProps> = ({
  closeSelf,
  highlightEndpoint,
  embedded = false
}) => {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const pluginsQuery = useDbListQuery<PluginRecordData>('plugins', 500, 0)
  const configured = usePluginConfigStatusQuery().data
  const [busyIds, setBusyIds] = useState<Set<string>>(new Set())
  // The plugin being removed and the comics that go with it (null while they're looked up).
  const [removal, setRemoval] = useState<{ id: string; comics: LibraryListItem[] | null } | null>(
    null
  )
  const [highlighted, setHighlighted] = useState(
    highlightEndpoint ? normalizeBaseUrl(highlightEndpoint) : null
  )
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

  const refreshPlugins = () =>
    queryClient.invalidateQueries({ queryKey: ['rest', 'db', 'list', 'plugins'] })

  const withBusy = async (id: string, action: () => Promise<unknown>) => {
    setBusyIds((current) => new Set(current).add(id))
    try {
      await action()
      await refreshPlugins()
    } catch (error) {
      // Account errors carry the website's technical message: say what happened instead.
      const description =
        error instanceof WebsiteRequestError
          ? t(
              isWebsiteRefusal(error)
                ? 'plugins.sync.accountRefused'
                : 'plugins.sync.accountUnreachable'
            )
          : error instanceof Error
            ? error.message
            : undefined
      toast.error(t('plugins.errors.actionFailed'), { description })
    } finally {
      setBusyIds((current) => {
        const next = new Set(current)
        next.delete(id)
        return next
      })
    }
  }

  // Both go to the account first (services/pluginSync), so every signed-in device follows.
  const toggleEnabled = (record: DbRecord<PluginRecordData>) =>
    withBusy(record.id, () => setPluginEnabled(record, record.data.enabled === false))

  const askToRemove = (id: string) => {
    const record = recordsById.get(id)
    if (!record) return
    setRemoval({ id, comics: null })
    comicsRemovedWith(record)
      .then((comics) => setRemoval((current) => (current?.id === id ? { id, comics } : current)))
      .catch(() => {
        setRemoval(null)
        toast.error(t('plugins.errors.actionFailed'))
      })
  }

  const removePlugin = (id: string) => {
    setRemoval(null)
    const record = recordsById.get(id)
    if (!record) return
    return withBusy(id, async () => {
      await afterComicsRemoved(queryClient, await removePluginEverywhere(record))
    })
  }

  const openSetup = (endpoint: string, url: string) =>
    void openPluginSetup(endpoint, url).catch((error) =>
      toast.error(t('plugins.errors.actionFailed'), {
        description: error instanceof Error ? error.message : String(error)
      })
    )

  const forgetSettings = (id: string, name: string) =>
    withBusy(id, async () => {
      queryClient.setQueryData(restQueryKeys.pluginConfig, await forgetPluginConfig(id))
      toast.success(t('plugins.setup.forgotten', { name }))
    })

  const syncStatus = usePluginSyncStore((state) => state.status)
  const signedIn = useAppStore((state) => Boolean(state.account?.token))
  const syncNow = () =>
    syncPlugins()
      .then(() => refreshPlugins())
      .catch(() => undefined)

  return (
    <div
      className={
        embedded
          ? 'relative flex min-h-full flex-col'
          : 'relative flex min-h-full flex-col bg-background pb-[var(--cu-safe-bottom,0px)] pt-[var(--cu-safe-top,0px)]'
      }
    >
      <header className="flex items-center gap-3 border-b border-border/50 px-4 py-3 sm:px-6">
        <div className="min-w-0 flex-1">
          <h2 className="text-lg font-medium">{t('plugins.title')}</h2>
          <p className="text-xs text-muted-foreground">{t('plugins.subtitle')}</p>
          {signedIn && (
            <p
              className={cn(
                'mt-1 flex items-center gap-1.5 text-xs',
                syncStatus === 'failed' ? 'text-destructive' : 'text-muted-foreground'
              )}
              aria-live="polite"
            >
              {syncStatus === 'syncing' ? (
                <Loader2 className="size-3 animate-spin" />
              ) : syncStatus === 'failed' ? (
                <CloudOff className="size-3" />
              ) : null}
              {t(
                syncStatus === 'syncing'
                  ? 'plugins.sync.syncing'
                  : syncStatus === 'failed'
                    ? 'plugins.sync.failed'
                    : 'plugins.sync.synced'
              )}
              {syncStatus !== 'syncing' && (
                <button
                  type="button"
                  onClick={syncNow}
                  className="inline-flex items-center gap-1 rounded px-1 underline-offset-2 hover:underline"
                  aria-label={t('plugins.sync.retry')}
                >
                  <RefreshCw className="size-3" />
                  {syncStatus === 'failed' ? t('plugins.sync.retry') : null}
                </button>
              )}
            </p>
          )}
        </div>
        {!embedded && (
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
        )}
      </header>

      <p className="border-b border-border/50 px-4 py-3 text-xs text-muted-foreground sm:px-6">
        {t('plugins.add.hint')}
      </p>

      <ul className="flex-1 divide-y divide-border/40">
        {pluginsQuery.isLoading ? (
          <li className="px-6 py-8 text-center text-sm text-muted-foreground">
            {t('plugins.loading')}
          </li>
        ) : plugins.length === 0 ? (
          <li className="px-6 py-8 text-center text-sm text-muted-foreground">
            {t('plugins.empty')}
          </li>
        ) : (
          plugins.map((plugin) => {
            const record = recordsById.get(plugin.id)
            const version = typeof record?.data.version === 'string' ? record.data.version : null
            const isBuiltIn = BUILT_IN_PLUGIN_IDS.has(plugin.id)
            const isBusy = busyIds.has(plugin.id)
            const removing = removal?.id === plugin.id ? removal : null
            const comicsToRemove = removing?.comics ?? []
            const setup = setupOf(record?.data.setup)
            const hasSettings = Boolean(configured?.has(plugin.id))
            const needsSetup = Boolean(setup?.required && configured && !hasSettings)
            const isHighlighted =
              highlighted !== null && normalizeBaseUrl(plugin.endpoint) === highlighted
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
                    {version ? (
                      <span className="text-xs text-muted-foreground">v{version}</span>
                    ) : null}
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
                    {needsSetup ? (
                      <Badge className="bg-yellow-400 px-1.5 py-0 text-[10px] text-black">
                        {t('plugins.setup.needed')}
                      </Badge>
                    ) : null}
                  </div>
                  {setup || hasSettings ? (
                    <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5">
                      {setup ? (
                        <Button
                          type="button"
                          variant={needsSetup ? 'default' : 'outline'}
                          size="sm"
                          className="h-8 pointer-coarse:h-10"
                          onClick={() => openSetup(plugin.endpoint, setup.url)}
                        >
                          <KeyRound className="size-3.5" />
                          {hasSettings ? t('plugins.setup.change') : t('plugins.setup.open')}
                        </Button>
                      ) : null}
                      {hasSettings ? (
                        <>
                          <span className="text-xs text-muted-foreground">{t('plugins.setup.saved')}</span>
                          <button
                            type="button"
                            disabled={isBusy}
                            className="text-xs text-muted-foreground underline-offset-2 hover:text-destructive hover:underline disabled:opacity-50 pointer-coarse:min-h-10"
                            onClick={() => void forgetSettings(plugin.id, plugin.name)}
                          >
                            {t('plugins.setup.forget')}
                          </button>
                        </>
                      ) : null}
                      {needsSetup ? (
                        <p className="w-full text-xs text-muted-foreground">{t('plugins.setup.neededHint')}</p>
                      ) : null}
                    </div>
                  ) : null}
                  {comicsToRemove.length ? (
                    <div
                      role="alert"
                      className="mt-3 rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm"
                    >
                      <p>
                        {t('plugins.removeWithComics.message', {
                          name: plugin.name,
                          count: comicsToRemove.length,
                          titles: [
                            ...comicsToRemove.slice(0, 5).map((comic) => comic.title),
                            ...(comicsToRemove.length > 5
                              ? [t('plugins.removeWithComics.more', { count: comicsToRemove.length - 5 })]
                              : [])
                          ].join(', ')
                        })}
                      </p>
                      <div className="mt-2 flex flex-wrap gap-2">
                        <Button
                          type="button"
                          variant="destructive"
                          size="sm"
                          className="h-9 pointer-coarse:h-10"
                          disabled={isBusy}
                          onClick={() => void removePlugin(plugin.id)}
                        >
                          {t('plugins.removeWithComics.confirm', { count: comicsToRemove.length })}
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="h-9 pointer-coarse:h-10"
                          onClick={() => setRemoval(null)}
                          autoFocus
                        >
                          {t('plugins.removeWithComics.cancel')}
                        </Button>
                      </div>
                    </div>
                  ) : null}
                </div>

                <div className="flex shrink-0 items-center gap-1">
                  {isBusy || (removing && removing.comics === null) ? (
                    <Loader2 className="size-4 animate-spin text-muted-foreground" />
                  ) : null}
                  {record ? (
                    <button
                      type="button"
                      role="switch"
                      aria-checked={plugin.enabled}
                      aria-label={t(plugin.enabled ? 'plugins.disable' : 'plugins.enable', {
                        name: plugin.name
                      })}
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
                  {isBuiltIn || comicsToRemove.length ? null : removing?.comics ? (
                    <Button
                      type="button"
                      variant="destructive"
                      size="sm"
                      className="h-9 pointer-coarse:h-10"
                      disabled={isBusy}
                      onClick={() => void removePlugin(plugin.id)}
                      onBlur={() => setRemoval(null)}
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
                      disabled={isBusy || Boolean(removing)}
                      onClick={() => askToRemove(plugin.id)}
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
