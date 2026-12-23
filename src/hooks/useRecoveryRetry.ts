import { useEffect, useRef } from 'react'
import { onRecoveryCheck } from 'services'

/** While `failed`, calls `retry` when the connection may be back (see `services/recovery`). */
export function useRecoveryRetry(failed: boolean, retry: () => void) {
  const latest = useRef(retry)
  useEffect(() => {
    latest.current = retry
  })
  useEffect(() => (failed ? onRecoveryCheck(() => latest.current()) : undefined), [failed])
}
