/** Set by Android's MainActivity: what the system bars cover, "top,right,bottom,left" in CSS pixels. */
interface SafeAreaBridge {
  get: () => string
}

const SIDES = ['top', 'right', 'bottom', 'left'] as const
type Insets = Record<(typeof SIDES)[number], number>

let current: Insets = { top: 0, right: 0, bottom: 0, left: 0 }

/** The space the system bars cover, for what is placed by script (menus). CSS uses `--cu-safe-*`. */
export const safeAreaInsets = (): Insets => current

/**
 * Keeps `--cu-safe-*` at what Android's bars cover. On <html>, not #root: menus and sheets are
 * drawn on <body>. The numbers come from Android because older webviews don't give the page the
 * navigation bar in `env(safe-area-inset-*)`.
 */
export const watchSafeArea = () => {
  const bridge = (window as Window & { CuSafeArea?: SafeAreaBridge }).CuSafeArea
  if (!bridge) return

  const apply = () => {
    const sizes = bridge.get().split(',').map(Number)
    const next = { ...current }
    SIDES.forEach((side, index) => {
      next[side] = sizes[index] || 0
      document.documentElement.style.setProperty(`--cu-safe-${side}`, `${next[side]}px`)
    })
    current = next
  }

  window.addEventListener('cu-safe-area', apply)
  apply()
}
