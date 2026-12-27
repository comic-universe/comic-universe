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
import { startOnLibrary, watchSafeArea } from 'utils'

const rootElement = document.getElementById('root') as HTMLElement | null

const applyRuntimeClasses = (platform?: string) => {
  rootElement?.classList.add('tauri-runtime')
  rootElement?.classList.remove('android-runtime')
  // Radix portals render on <body>, outside #root, so mobile CSS keys off <html>.
  document.documentElement.classList.toggle('android-runtime', platform === 'android')

  if (!rootElement) {
    return
  }

  rootElement.style.removeProperty('border-radius')
  rootElement.style.removeProperty('clip-path')

  if (platform === 'android') {
    rootElement.classList.add('android-runtime')
    // Edge-to-edge: the webview must not fit the page to the bars itself, `--cu-safe-*` does.
    const viewport = document.querySelector('meta[name="viewport"]')
    const viewportContent = viewport?.getAttribute('content') ?? ''
    if (viewport && !viewportContent.includes('viewport-fit')) {
      viewport.setAttribute('content', `${viewportContent}, viewport-fit=cover`)
    }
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

watchSafeArea()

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
          <Toaster
            position="top-right"
            offset={{ top: 'calc(24px + var(--cu-safe-top))', right: 'calc(24px + var(--cu-safe-right))' }}
            mobileOffset={{ top: 'calc(16px + var(--cu-safe-top))' }}
          />
        </ThemeProvider>
      </I18nextProvider>
    </QueryClientProvider>
  </React.StrictMode>
)
