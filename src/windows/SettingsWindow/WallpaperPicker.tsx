import { ChangeEvent, FC, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { ImagePlus, Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { starrySkyPreview, wallpaper as defaultWallpaper } from 'assets'
import {
  deleteWallpaper,
  getWallpaperImage,
  saveWallpaper,
  useWallpapersQuery,
  wallpaperFromFile,
  wallpapersKey,
  type WallpaperPreview
} from 'services/wallpapers'
import { customWallpaper, useSettingsStore } from 'stores'
import { WallpaperTile } from './WallpaperTile'

/** The app's background, chosen from pictures of each one. The user can add their own images. */
export const WallpaperPicker: FC = () => {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const wallpaper = useSettingsStore((state) => state.wallpaper)
  const setWallpaper = useSettingsStore((state) => state.setWallpaper)
  const own = useWallpapersQuery().data ?? []
  const fileInput = useRef<HTMLInputElement>(null)
  const [adding, setAdding] = useState(false)
  const refresh = () => queryClient.invalidateQueries({ queryKey: wallpapersKey })

  const add = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    // So choosing the same file again still counts as a change.
    event.target.value = ''
    if (!file) return
    setAdding(true)
    try {
      const added = await wallpaperFromFile(file)
      await saveWallpaper(added)
      await refresh()
      setWallpaper(customWallpaper(added.id))
    } catch (error) {
      console.warn('[wallpapers]', error)
      toast.error(t('settings.general.wallpaperFailed'))
    } finally {
      setAdding(false)
    }
  }

  const remove = async (entry: WallpaperPreview) => {
    const key = customWallpaper(entry.id)
    const wasChosen = wallpaper === key
    try {
      const image = await getWallpaperImage(entry.id)
      if (wasChosen) setWallpaper('starrySky')
      await deleteWallpaper(entry.id)
      await refresh()
      toast(t('settings.general.wallpaperRemoved', { name: entry.name }), {
        action: image
          ? {
              label: t('settings.common.undo'),
              onClick: () =>
                void saveWallpaper({ ...entry, image })
                  .then(refresh)
                  .then(() => wasChosen && setWallpaper(key))
                  .catch(() => toast.error(t('settings.general.wallpaperFailed')))
            }
          : undefined
      })
    } catch (error) {
      console.warn('[wallpapers]', error)
      toast.error(t('settings.general.wallpaperFailed'))
    }
  }

  return (
    <div className="py-4">
      <p className="text-sm font-medium">{t('settings.general.wallpaper')}</p>
      <p className="mt-1 text-xs text-muted-foreground">
        {t('settings.general.wallpaperDescription')}
      </p>
      <div
        role="radiogroup"
        aria-label={t('settings.general.wallpaper')}
        className="mt-3 grid grid-cols-2 gap-3 lg:grid-cols-3"
      >
        <WallpaperTile
          name={t('settings.general.wallpaperStarrySky')}
          preview={starrySkyPreview}
          chosen={wallpaper === 'starrySky'}
          onChoose={() => setWallpaper('starrySky')}
        />
        <WallpaperTile
          name={t('settings.general.wallpaperImage')}
          preview={defaultWallpaper}
          chosen={wallpaper === 'default'}
          onChoose={() => setWallpaper('default')}
        />
        {own.map((entry) => (
          <WallpaperTile
            key={entry.id}
            name={entry.name}
            preview={entry.preview}
            chosen={wallpaper === customWallpaper(entry.id)}
            onChoose={() => setWallpaper(customWallpaper(entry.id))}
            removeLabel={t('settings.general.wallpaperRemove', { name: entry.name })}
            onRemove={() => void remove(entry)}
          />
        ))}
        <button
          type="button"
          disabled={adding}
          onClick={() => fileInput.current?.click()}
          className="flex aspect-video flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed border-border text-xs text-muted-foreground hover:border-foreground/40 hover:text-foreground disabled:opacity-60"
        >
          {adding ? <Loader2 className="size-5 animate-spin" /> : <ImagePlus className="size-5" />}
          {t('settings.general.wallpaperAdd')}
        </button>
      </div>
      <input
        ref={fileInput}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(event) => void add(event)}
      />
    </div>
  )
}
