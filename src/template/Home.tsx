import { FC, useCallback, useEffect, useRef, useState } from 'react'
import { useOpenWindow } from '@pablovsouza/react-window-manager'
import { useTranslation } from 'react-i18next'
import { useAccountSyncStore, useAppStore } from 'stores'
import {
  isWebsiteRefusal,
  readDeviceName,
  useAccountSessionQuery,
  useApiHealthQuery,
  useClearAccountSessionMutation,
  useSaveAccountSessionMutation,
  useWebsiteGenerateAppTokenMutation,
  useWebsiteVerifyTokenQuery
} from '../services'
import { LeftList, LeftNav, MainContent, TopBar, UpdateNotice } from 'components'
import { MobileLibraryDrawer } from './MobileLibraryDrawer'
import { OpeningSkeleton } from './OpeningSkeleton'
import { useOpeningGate } from './useOpeningGate'
import { onPluginInstalled } from 'services/deepLink'

export const Home: FC = () => {
  const { t } = useTranslation()
  // Only mount the list for the current layout (each one loads covers and runs its effects).
  const [isDesktopLayout, setIsDesktopLayout] = useState(
    () => window.matchMedia('(min-width: 768px)').matches
  )
  useEffect(() => {
    const query = window.matchMedia('(min-width: 768px)')
    const update = () => setIsDesktopLayout(query.matches)
    query.addEventListener('change', update)
    return () => query.removeEventListener('change', update)
  }, [])
  const account = useAppStore((state) => state.account)
  const accountHydrated = useAppStore((state) => state.accountHydrated)
  const hydrateAccount = useAppStore((state) => state.hydrateAccount)
  const setAccount = useAppStore((state) => state.setAccount)
  const logout = useAppStore((state) => state.logout)
  const selectedWorkId = useAppStore((state) => state.selectedWorkId)
  const setSelectedWorkId = useAppStore((state) => state.setSelectedWorkId)
  const openWindow = useOpenWindow()
  const apiHealthQuery = useApiHealthQuery()
  const accountSessionQuery = useAccountSessionQuery()
  const { mutate: saveAccountSession } = useSaveAccountSessionMutation()
  const { mutate: clearAccountSession } = useClearAccountSessionMutation()
  const renewTokenMutation = useWebsiteGenerateAppTokenMutation()
  const loginWindowRequestedRef = useRef(false)
  const shouldRenewFromExpiry = (() => {
    if (!account?.expiresAt) return false
    const expiresAtMs = Date.parse(account.expiresAt)
    if (Number.isNaN(expiresAtMs)) return false
    const renewWindowMs = 60_000
    return expiresAtMs <= Date.now() + renewWindowMs
  })()
  const verifyTokenQuery = useWebsiteVerifyTokenQuery(
    account && !shouldRenewFromExpiry ? account.token : null
  )
  const setCheckedToken = useAccountSyncStore((state) => state.setCheckedToken)
  const verifyAnswered =
    verifyTokenQuery.isSuccess ||
    (verifyTokenQuery.isError && !isWebsiteRefusal(verifyTokenQuery.error))
  useEffect(() => {
    setCheckedToken(account && verifyAnswered ? account.token : null)
  }, [account, verifyAnswered, setCheckedToken])
  const waitingForSync = useOpeningGate()
  const renewingTokenRef = useRef(false)
  const renewedFromTokenRef = useRef<string | null>(null)

  // A device signed in under an old name (Android was "localhost" before 3.0.0-beta.7) takes its
  // current one by renewing the session once: the website renames the same entry.
  const deviceNameCheckedRef = useRef<string | null>(null)
  useEffect(() => {
    // Only once the start-up check of this session answered: renewing replaces the token, and a
    // check still on its way with the old one would be refused and sign the device out.
    if (!account || !verifyTokenQuery.isSuccess) return
    if (deviceNameCheckedRef.current === account.websiteUserId) return
    deviceNameCheckedRef.current = account.websiteUserId
    void (async () => {
      const name = await readDeviceName()
      if (!name || name === account.deviceName || renewingTokenRef.current) return
      renewingTokenRef.current = true
      try {
        const renewal = await renewTokenMutation.mutateAsync({
          token: account.token,
          userId: account.websiteUserId,
          deviceName: name
        })
        const current = useAppStore.getState().account
        if (!current || current.token !== account.token) return
        const renamed = {
          ...current,
          token: renewal.token,
          expiresAt: renewal.expiresAt,
          deviceName: renewal.deviceName
        }
        setAccount(renamed)
        saveAccountSession(renamed)
      } catch (error) {
        // Not reached or refused: the name stays, and the session checks above handle a refusal.
        console.warn('[account] device name not updated:', error)
      } finally {
        renewingTokenRef.current = false
      }
    })()
  }, [account, verifyTokenQuery.isSuccess, renewTokenMutation, setAccount, saveAccountSession])

  const openLoginWindow = useCallback(() => {
    loginWindowRequestedRef.current = true
    openWindow({
      component: 'LoginWindow'
    })
  }, [openWindow])

  useEffect(() => {
    if (account) {
      loginWindowRequestedRef.current = false
    }
  }, [account])

  // Show what an install link added (the deep-link bridge lives outside the window manager).
  useEffect(
    () =>
      onPluginInstalled((endpoint) =>
        openWindow({
          component: 'SettingsWindow',
          props: { tab: 'plugins', highlightEndpoint: endpoint }
        })
      ),
    [openWindow]
  )

  useEffect(() => {
    if (!accountHydrated && apiHealthQuery.isSuccess && accountSessionQuery.isSuccess) {
      hydrateAccount(accountSessionQuery.data ?? null)
    }
  }, [
    accountHydrated,
    apiHealthQuery.isSuccess,
    accountSessionQuery.data,
    accountSessionQuery.isSuccess,
    hydrateAccount
  ])

  useEffect(() => {
    if (
      accountHydrated ||
      !apiHealthQuery.isSuccess ||
      !accountSessionQuery.isError ||
      accountSessionQuery.fetchStatus !== 'idle'
    ) {
      return
    }

    void accountSessionQuery.refetch()
  }, [
    accountHydrated,
    apiHealthQuery.isSuccess,
    accountSessionQuery.fetchStatus,
    accountSessionQuery.isError,
    accountSessionQuery.refetch
  ])

  useEffect(() => {
    if (
      accountHydrated ||
      apiHealthQuery.isSuccess ||
      apiHealthQuery.fetchStatus !== 'idle'
    ) {
      return
    }

    const timeoutId = window.setTimeout(() => {
      void apiHealthQuery.refetch()
    }, 1000)

    return () => {
      window.clearTimeout(timeoutId)
    }
  }, [
    accountHydrated,
    apiHealthQuery.fetchStatus,
    apiHealthQuery.isSuccess,
    apiHealthQuery.refetch
  ])

  useEffect(() => {
    if (
      accountHydrated ||
      !apiHealthQuery.isSuccess ||
      accountSessionQuery.isSuccess ||
      accountSessionQuery.fetchStatus !== 'idle'
    ) {
      return
    }

    const timeoutId = window.setTimeout(() => {
      void accountSessionQuery.refetch()
    }, 1000)

    return () => {
      window.clearTimeout(timeoutId)
    }
  }, [
    accountHydrated,
    apiHealthQuery.isSuccess,
    accountSessionQuery.fetchStatus,
    accountSessionQuery.isSuccess,
    accountSessionQuery.refetch
  ])

  useEffect(() => {
    let cancelled = false
    let openFrame = 0

    if (!accountHydrated || !apiHealthQuery.isSuccess) {
      return () => {
        cancelled = true
        if (openFrame) {
          window.cancelAnimationFrame(openFrame)
        }
      }
    }

    if (!account && !loginWindowRequestedRef.current) {
      openFrame = window.requestAnimationFrame(() => {
        if (!cancelled) {
          openLoginWindow()
        }
      })
    }
    const shouldRenewFromError =
      account &&
      verifyTokenQuery.isError &&
      // Offline or the website down: keep the session and check again later.
      isWebsiteRefusal(verifyTokenQuery.error) &&
      renewedFromTokenRef.current !== account.token

    if (
      account &&
      (shouldRenewFromExpiry || shouldRenewFromError) &&
      !renewingTokenRef.current &&
      renewedFromTokenRef.current !== account.token
    ) {
      renewingTokenRef.current = true
      renewedFromTokenRef.current = account.token

      void (async () => {
        try {
          if (!account.websiteUserId) {
            throw new Error('Missing website user id for token renewal')
          }
          const renewal = await renewTokenMutation.mutateAsync({
            token: account.token,
            userId: account.websiteUserId,
            deviceName: account.deviceName
          })

          const renewedAccount = {
            ...account,
            token: renewal.token,
            expiresAt: renewal.expiresAt,
            deviceName: renewal.deviceName
          }

          setAccount(renewedAccount)
          saveAccountSession(renewedAccount)
        } catch (error) {
          // Only sign out when the website refused the renewal, never because it couldn't be
          // reached: the saved session stays and the next start tries again.
          if (!isWebsiteRefusal(error)) return
          logout()
          clearAccountSession()
          if (!loginWindowRequestedRef.current) {
            openFrame = window.requestAnimationFrame(() => {
              if (!cancelled) {
                openLoginWindow()
              }
            })
          }
        } finally {
          renewingTokenRef.current = false
        }
      })()
    }
    if (account && verifyTokenQuery.data) {
      const verified = verifyTokenQuery.data
      const nextAccount = {
        ...account,
        websiteUserId: verified.user.id,
        email: verified.user.email,
        username: verified.user.username,
        displayName: verified.user.displayName,
        deviceName: verified.deviceName,
        expiresAt: verified.expiresAt
      }
      const unchanged =
        account.websiteUserId === nextAccount.websiteUserId &&
        account.email === nextAccount.email &&
        account.username === nextAccount.username &&
        account.displayName === nextAccount.displayName &&
        account.deviceName === nextAccount.deviceName &&
        account.expiresAt === nextAccount.expiresAt

      if (!unchanged) {
        setAccount(nextAccount)
        saveAccountSession(nextAccount)
      }
    }

    return () => {
      cancelled = true
      if (openFrame) {
        window.cancelAnimationFrame(openFrame)
      }
    }
  }, [
    account,
    accountHydrated,
    shouldRenewFromExpiry,
    verifyTokenQuery.data,
    verifyTokenQuery.isError,
    renewTokenMutation,
    openLoginWindow,
    setAccount,
    logout,
    clearAccountSession,
    saveAccountSession,
    hydrateAccount,
    apiHealthQuery.isSuccess
  ])

  // const { wallpaper, setWallpaper } = useAppStore()

  // const wallpapers = [
  //   'starrySky',
  //   'default',
  //   'https://wallpapers-clan.com/wp-content/uploads/2026/01/monkey-d-luffy-floating-ring-summer-vibes-desktop-wallpaper-cover.jpg',
  //   'https://www.pixground.com/wp-content/uploads/2023/05/Yoriichi-Tsugikuni-Demon-Slayer-4K-Anime-Wallpaper-1081x608.jpg',
  //   'https://4kwallpapers.com/images/wallpapers/anime-girl-5120x2880-15604.jpg'
  // ]

  // const changeWallpaper = () => {
  //   const currentIndex = wallpapers.indexOf(wallpaper)
  //   const nextIndex = currentIndex >= 0 ? (currentIndex + 1) % wallpapers.length : 0
  //   setWallpaper(wallpapers[nextIndex])
  // }

  // useEffect(() => {
  //   setTimeout(() => {
  //     changeWallpaper()
  //   }, 10000)
  // }, [wallpaper])

  if (!accountHydrated) {
    return (
      <div className="grid size-full place-items-center bg-background px-4 text-center text-sm text-foreground/70">
        {t('app.connectingBackend')}
      </div>
    )
  }

  if (waitingForSync) return <OpeningSkeleton />

  return (
    <div className="relative size-full">
      <div className="grid size-full grid-cols-1 grid-rows-[calc(3.5rem+var(--cu-safe-top,0px))_minmax(0,1fr)] gap-px md:grid-cols-[15rem_minmax(0,1fr)] md:grid-rows-[calc(3.5rem+var(--cu-safe-top,0px))_3.5rem_minmax(0,1fr)]">
        <TopBar className="col-start-1 row-start-1 md:col-span-2" />
        <LeftNav
          className="hidden md:flex md:col-start-1 md:row-start-2"
        />
        {isDesktopLayout ? (
          <LeftList
            className="hidden md:block md:col-start-1 md:row-start-3"
            selectedWorkId={selectedWorkId}
            onSelectWork={setSelectedWorkId}
          />
        ) : null}
        <MainContent
          className="col-start-1 row-start-2 md:col-start-2 md:row-start-2 md:row-span-2"
          selectedWorkId={selectedWorkId}
        />
      </div>

      {isDesktopLayout ? null : (
        <MobileLibraryDrawer selectedWorkId={selectedWorkId} onSelectWork={setSelectedWorkId} />
      )}

      <UpdateNotice />
    </div>
  )
}
