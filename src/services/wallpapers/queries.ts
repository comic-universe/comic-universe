import { useQuery } from '@tanstack/react-query'
import { getWallpaperImage, listWallpapers } from './storage'

export const wallpapersKey = ['wallpapers'] as const

export const useWallpapersQuery = () =>
  useQuery({ queryKey: [...wallpapersKey, 'list'], queryFn: listWallpapers, staleTime: Infinity })

/** The image of one of the user's backgrounds; null data when it no longer exists. */
export const useWallpaperImageQuery = (id: string | null) =>
  useQuery({
    queryKey: [...wallpapersKey, 'image', id],
    queryFn: () => getWallpaperImage(id!),
    enabled: id !== null,
    staleTime: Infinity
  })
