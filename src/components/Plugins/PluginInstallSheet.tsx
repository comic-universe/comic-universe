import { FC, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { AlertTriangle, KeyRound, Loader2, ShieldCheck } from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from 'components/ui/badge'
import { Button } from 'components/ui/button'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle
} from 'components/ui/sheet'
import {
  dbList,
  inspectPlugin,
  restQueryKeys,
  savePluginConfig,
  type DbRecord,
  type PluginPreview
} from 'services'
import { describePlugin, isValidPluginConfig, notifyPluginInstalled, savePlugin } from 'services/deepLink'
import {
  addPluginToAccount,
  BUILT_IN_PLUGIN_IDS,
  endpointOf,
  movePlugin,
  normalizeAddress,
  type LocalPluginData
} from 'services/pluginSync'
import { useAppStore } from 'stores'

const hostOf = (address: string): string => {
  try {
    return new URL(address).host
  } catch {
    return address
  }
}

/**
 * The installed plugin this one says it is: a plugin's tag tells what it is, its address only
 * where. Anyone can write any tag, so taking its place at another address is the user's call.
 */
const findSamePlugin = async (
  preview: PluginPreview,
  tag: string | null
): Promise<DbRecord<LocalPluginData> | null> => {
  if (!tag) return null
  const records = await dbList<LocalPluginData>('plugins', 1000)
  return (
    records.find(
      (record) =>
        record.data.tag === tag && endpointOf(record.data) !== normalizeAddress(preview.endpoint)
    ) ?? null
  )
}

/**
 * Every plugin install ends here, from a link on the plugin's page: the app looks the
 * address up (through Rust), shows what it found, and saves nothing until the user confirms.
 * Settings from the plugin's setup page, if the link has them, are saved with it: on this
 * device only, through Rust, which sends them only to this plugin. A plugin that is already
 * installed at another address moves here instead, if the user says so, and keeps everything.
 */
export const PluginInstallSheet: FC = () => {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const address = useAppStore((state) => state.pendingPluginAddress)
  const config = useAppStore((state) => state.pendingPluginConfig)
  const close = useAppStore((state) => state.clearPluginInstall)
  const [saving, setSaving] = useState(false)

  const lookup = useQuery({
    queryKey: ['plugin-install', address],
    enabled: Boolean(address),
    retry: false,
    gcTime: 0,
    queryFn: async () => {
      const preview = await inspectPlugin(address ?? '')
      const description = describePlugin(preview)
      return { preview, description, same: await findSamePlugin(preview, description.tag) }
    }
  })

  const found = lookup.data
  const badConfig = Boolean(config && !isValidPluginConfig(config))
  const sameName = found?.same ? found.same.data.name || found.same.id : ''
  const sameBuiltIn = Boolean(found?.same && BUILT_IN_PLUGIN_IDS.has(found.same.id))
  /** The installed plugin that would move to this address. */
  const moving = found?.same && !sameBuiltIn ? found.same : null
  const blocked = Boolean(found?.preview.builtIn || sameBuiltIn || badConfig)
  const titleKey = moving ? 'moveTitle' : found?.preview.installedId ? 'updateTitle' : 'title'
  const actionKey = moving ? 'move' : found?.preview.installedId ? 'update' : 'add'

  const confirm = async () => {
    if (!found || blocked) return
    setSaving(true)
    try {
      // The account first: it's the source of truth, and other devices follow it.
      let name = found.description.name
      try {
        if (moving) name = await movePlugin(moving, found.preview.endpoint)
        else
          await addPluginToAccount(
            found.preview.installedId ?? found.preview.id,
            found.preview.endpoint,
            name
          )
      } catch (error) {
        toast.error(t(moving ? 'plugins.install.moveFailed' : 'plugins.sync.accountSaveFailed'), {
          description: error instanceof Error ? error.message : undefined
        })
        return
      }
      if (!moving) name = (await savePlugin(found.preview)).name
      await queryClient.invalidateQueries({ queryKey: ['rest', 'db', 'list', 'plugins'] })
      if (config) {
        try {
          queryClient.setQueryData(
            restQueryKeys.pluginConfig,
            await savePluginConfig(moving?.id ?? found.preview.installedId ?? found.preview.id, config)
          )
        } catch (error) {
          toast.error(t('plugins.install.configSaveFailed'), {
            description: error instanceof Error ? error.message : undefined
          })
        }
      }
      toast.success(t(moving ? 'plugins.install.moved' : 'plugins.add.success', { name }))
      notifyPluginInstalled(found.preview.endpoint)
      close()
    } catch (error) {
      toast.error(t('plugins.install.failed'), {
        description: error instanceof Error ? error.message : undefined
      })
    } finally {
      setSaving(false)
    }
  }

  const provides = found
    ? found.description.capabilities.map((capability) => t(`plugins.capabilities.${capability}`))
    : []

  return (
    <Sheet open={Boolean(address)} onOpenChange={(open) => !open && !saving && close()}>
      <SheetContent side="bottom" showCloseButton={false} className="gap-0">
        <SheetHeader>
          <SheetTitle>
            {t(`plugins.install.${titleKey}`, { name: sameName })}
          </SheetTitle>
          <SheetDescription>{t('plugins.install.trust')}</SheetDescription>
        </SheetHeader>

        <div className="space-y-3 px-4 pb-2">
          {lookup.isPending && (
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin" />
              {t('plugins.install.checking')}
            </p>
          )}

          {lookup.isError && (
            <p className="flex items-start gap-2 rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
              <AlertTriangle className="mt-0.5 size-4 shrink-0" />
              <span>
                {t('plugins.install.notFound')}
                <span className="block text-xs opacity-80">
                  {lookup.error instanceof Error ? lookup.error.message : null}
                </span>
              </span>
            </p>
          )}

          {found && (
            <div className="space-y-3 rounded-lg border border-border/60 bg-white/5 p-3">
              <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                <span className="text-lg font-medium">{found.description.name}</span>
                {found.description.version && (
                  <span className="text-xs text-muted-foreground">v{found.description.version}</span>
                )}
              </div>
              <p className="flex items-center gap-1.5 break-all text-sm text-muted-foreground">
                <ShieldCheck className="size-4 shrink-0 text-emerald-400" />
                <span>
                  <span className="text-foreground">{new URL(found.preview.endpoint).host}</span>
                  {new URL(found.preview.endpoint).pathname}
                </span>
              </p>
              <div className="flex flex-wrap gap-1.5">
                {provides.map((label) => (
                  <Badge key={label} variant="outline">
                    {label}
                  </Badge>
                ))}
                {found.description.languageCodes.length > 0 && (
                  <Badge variant="outline">
                    {t('plugins.languages', { count: found.description.languageCodes.length })}
                  </Badge>
                )}
              </div>
            </div>
          )}

          {found?.preview.builtIn && (
            <p className="text-sm text-muted-foreground">{t('plugins.install.builtIn')}</p>
          )}
          {found && sameBuiltIn && !found.preview.builtIn && (
            <p className="text-sm text-destructive">{t('plugins.install.tagTaken', { name: sameName })}</p>
          )}
          {found && moving && !blocked && (
            <div className="space-y-2 text-sm text-muted-foreground">
              <p className="flex items-start gap-2 text-foreground">
                <AlertTriangle className="mt-0.5 size-4 shrink-0 text-yellow-400" />
                <span className="[overflow-wrap:anywhere]">
                  {t('plugins.install.moveWarning', {
                    name: sameName,
                    from: hostOf(endpointOf(moving.data)),
                    to: hostOf(found.preview.endpoint)
                  })}
                </span>
              </p>
              <p>{t('plugins.install.moveKeeps')}</p>
            </div>
          )}
          {found?.preview.installedId && !moving && !blocked && (
            <p className="text-sm text-muted-foreground">{t('plugins.install.alreadyInstalled')}</p>
          )}
          {found && config && !badConfig && (
            <p className="flex items-start gap-2 text-sm text-muted-foreground">
              <KeyRound className="mt-0.5 size-4 shrink-0 text-yellow-400" />
              <span>
                {t('plugins.install.withConfig')}
                {found.preview.installedId ? ` ${t('plugins.install.replacesConfig')}` : null}
              </span>
            </p>
          )}
          {found && badConfig && <p className="text-sm text-destructive">{t('plugins.install.badConfig')}</p>}
          {found && !config && found.description.setup?.required && !found.preview.installedId && !moving && (
            <p className="flex items-start gap-2 text-sm text-muted-foreground">
              <KeyRound className="mt-0.5 size-4 shrink-0" />
              <span>{t('plugins.install.needsSetup')}</span>
            </p>
          )}
        </div>

        <SheetFooter className="sm:flex-row">
          <Button type="button" variant="outline" onClick={close} disabled={saving}>
            {t('plugins.install.cancel')}
          </Button>
          <Button type="button" onClick={() => void confirm()} disabled={!found || blocked || saving}>
            {saving && <Loader2 className="size-4 animate-spin" />}
            {t(`plugins.install.${actionKey}`)}
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  )
}
