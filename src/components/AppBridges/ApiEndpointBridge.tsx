import { FC, useEffect } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { isTauri } from '@tauri-apps/api/core'
import { processDeepLinkUrl } from 'services/deepLink'
import { useAppStore } from 'stores'
import { accountSessionQueryKey, getApiBaseUrl, restQueryKeys, setApiBaseUrl } from 'services'

interface ApiEndpointPayload {
  host: string
  port: number
  baseUrl: string
}

const DEEP_LINK_EVENT = 'deep-link://urls'

export const ApiEndpointBridge: FC = () => {
  const queryClient = useQueryClient()

  useEffect(() => {
    let unlisten: (() => void) | undefined
    let unlistenDeepLink: (() => void) | undefined
    let unlistenDeepLinkFallback: (() => void) | undefined
    let removeDevDeepLinkListener: (() => void) | undefined
    let cancelled = false
    const handledUrls = new Set<string>()

    const setup = async () => {
      try {
        const { listen } = await import('@tauri-apps/api/event')

        unlisten = await listen<ApiEndpointPayload>('api://endpoint', (event) => {
          if (cancelled) return
          const nextBaseUrl = event.payload.baseUrl.trim()
          const currentBaseUrl = getApiBaseUrl().trim()
          if (!nextBaseUrl || nextBaseUrl === currentBaseUrl) {
            return
          }

          setApiBaseUrl(nextBaseUrl)
          void queryClient.invalidateQueries({ queryKey: restQueryKeys.health })
          void queryClient.invalidateQueries({ queryKey: accountSessionQueryKey })
          void queryClient.invalidateQueries({ queryKey: ['rest'] })
          console.info(
            `[comic-universe] REST API endpoint set to ${nextBaseUrl} (${event.payload.host}:${event.payload.port})`
          )
        })

        if (!isTauri()) return

        const processUrlList = async (urls: string[]) => {
          for (const raw of urls) {
            if (cancelled || handledUrls.has(raw)) continue
            handledUrls.add(raw)

            // A link only opens the install sheet; nothing is saved until the user confirms.
            const result = processDeepLinkUrl(raw)
            if (result?.kind === 'plugin-install') {
              useAppStore.getState().requestPluginInstall(result.address, result.config)
            }
          }
        }

        if (import.meta.env.DEV) {
          const fromQuery = new URLSearchParams(window.location.search).get('deep_link')
          if (fromQuery) {
            void processUrlList([fromQuery])
          }

          ;(window as Window & { __CU_DEBUG_DEEPLINK?: (url: string) => void }).__CU_DEBUG_DEEPLINK =
            (url: string) => {
              if (!url || typeof url !== 'string') return
              void processUrlList([url])
            }

          const devDeepLinkListener = (event: Event) => {
            const detail = (event as CustomEvent<string>).detail
            if (detail && typeof detail === 'string') {
              void processUrlList([detail])
            }
          }
          window.addEventListener('comic-universe:deeplink', devDeepLinkListener)
          removeDevDeepLinkListener = () => {
            window.removeEventListener('comic-universe:deeplink', devDeepLinkListener)
          }
        }

        const deepLink = await import('@tauri-apps/plugin-deep-link')
        unlistenDeepLink = await deepLink.onOpenUrl((urls) => {
          void processUrlList(urls)
        })

        const current = await deepLink.getCurrent()
        if (current && current.length > 0) {
          void processUrlList(current)
        }

        unlistenDeepLinkFallback = await listen<string[]>(DEEP_LINK_EVENT, (event) => {
          void processUrlList(event.payload || [])
        })
      } catch {
        // Browser dev mode: event bridge may not be available.
      }
    }

    void setup()

    return () => {
      cancelled = true
      unlisten?.()
      unlistenDeepLink?.()
      unlistenDeepLinkFallback?.()
      removeDevDeepLinkListener?.()
    }
  }, [queryClient])

  return null
}
