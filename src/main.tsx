import React from 'react'
import ReactDOM from 'react-dom/client'
import { HashRouter } from 'react-router-dom'
import { I18nextProvider } from 'react-i18next'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { invoke, isTauri } from '@tauri-apps/api/core'
import i18n from 'i18n'
import Routes from 'routes'
import 'style/style.css'
import { WindowProvider } from '@pablovsouza/react-window-manager'
import { ThemeProvider, WallpaperProvider } from 'providers'
import { windowRegistry } from 'windows'
import { ApiEndpointBridge, NewChaptersBridge, PluginInstallSheet, PluginSyncBridge } from 'components'
import { Toaster } from 'components/ui'
import { useSettingsStore } from 'stores'
import { startOnLibrary } from 'utils'

const rootElement = document.getElementById('root') as HTMLElement | null

const applyRuntimeClasses = (platform?: string) => {
  rootElement?.classList.add('tauri-runtime')
  rootElement?.classList.remove('android-runtime')
  // Radix portals render on <body>, outside #root, so mobile CSS keys off <html>.
  document.documentElement.classList.toggle('android-runtime', platform === 'android')

  if (!rootElement) {
    return
  }

  rootElement.style.removeProperty('--cu-safe-top')
  rootElement.style.removeProperty('--cu-safe-bottom')
  rootElement.style.removeProperty('border-radius')
  rootElement.style.removeProperty('clip-path')

  if (platform === 'android') {
    rootElement.classList.add('android-runtime')
    rootElement.style.setProperty('--cu-safe-top', 'max(env(safe-area-inset-top, 0px), 2.25rem)')
    // Edge-to-edge: the gesture bar / nav buttons draw over the bottom of the page.
    // env(safe-area-inset-*) is only reported with viewport-fit=cover (Android only: iOS
    // doesn't set these variables, so it keeps the default fit).
    const viewport = document.querySelector('meta[name="viewport"]')
    const viewportContent = viewport?.getAttribute('content') ?? ''
    if (viewport && !viewportContent.includes('viewport-fit')) {
      viewport.setAttribute('content', `${viewportContent}, viewport-fit=cover`)
    }
    rootElement.style.setProperty('--cu-safe-bottom', 'max(env(safe-area-inset-bottom, 0px), 1.5rem)')
    rootElement.style.setProperty('border-radius', '0')
    rootElement.style.setProperty('clip-path', 'none')
  }
}

const detectFallbackPlatform = () => {
  if (/Android/i.test(globalThis.navigator?.userAgent || '')) {
    return 'android'
  }

  return 'unknown'
}

if (isTauri()) {
  applyRuntimeClasses()
  void invoke<string>('get_runtime_platform')
    .then((platform) => {
      applyRuntimeClasses(platform)
    })
    .catch(() => {
      applyRuntimeClasses(detectFallbackPlatform())
    })
} else {
  rootElement?.classList.remove('tauri-runtime')
  rootElement?.classList.remove('android-runtime')
}

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 60_000,
      gcTime: 5 * 60_000,
      refetchOnWindowFocus: false,
      retry: 1,
      // The local API answers without internet: never pause a request because the system says
      // the device is offline. What needs the internet fails, and is asked again when it returns.
      networkMode: 'always',
      refetchOnReconnect: true
    },
    mutations: { networkMode: 'always' }
  }
})

startOnLibrary(useSettingsStore.getState().openTo === 'library')

ReactDOM.createRoot(rootElement as HTMLElement).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <I18nextProvider i18n={i18n}>
        <ThemeProvider>
          <ApiEndpointBridge />
          <PluginSyncBridge />
          <NewChaptersBridge />
          <HashRouter>
            <WallpaperProvider>
              <WindowProvider registry={windowRegistry}>
                <Routes />
              </WindowProvider>
            </WallpaperProvider>
          </HashRouter>
          <PluginInstallSheet />
          <Toaster position="top-right" />
        </ThemeProvider>
      </I18nextProvider>
    </QueryClientProvider>
  </React.StrictMode>
)
