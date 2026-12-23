import { useEffect, useState } from 'react'

/** Stays true for `ms` after `shown` turns false, so what is leaving can animate out. */
export function useLingering(shown: boolean, ms: number): boolean {
  const [lingering, setLingering] = useState(shown)

  useEffect(() => {
    if (shown) {
      setLingering(true)
      return
    }
    const timer = window.setTimeout(() => setLingering(false), ms)
    return () => window.clearTimeout(timer)
  }, [shown, ms])

  return shown || lingering
}
