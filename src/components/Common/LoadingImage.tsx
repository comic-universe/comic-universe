import {
  CSSProperties,
  FC,
  ImgHTMLAttributes,
  SyntheticEvent,
  useCallback,
  useEffect,
  useRef,
  useState
} from 'react'
import { loadingIcon } from 'assets'
import { Button } from 'components/ui/button'
import { onRecoveryCheck, type RecoveryCause } from 'services/recovery'
import { cn } from 'utils'

interface LoadingImageProps extends ImgHTMLAttributes<HTMLImageElement> {
  /** Classes for the wrapper that holds the image and the loading placeholder. */
  wrapperClassName?: string
  wrapperStyle?: CSSProperties
  /** Extra classes for the wrapper while the image is loading (e.g. a min-height). */
  loadingClassName?: string
  /** Shown instead if the image fails to load. */
  fallbackSrc?: string
  /** Replaces `className` where they differ while `fallbackSrc` is shown. */
  fallbackClassName?: string
  /** Without a fallback: says that the image failed, with a button to try again. */
  failedMessage?: string
  retryLabel?: string
  /** The image failed, or failed again when retried. */
  onFailed?: (src: string) => void
}

/** A retry still running after this is given up for a new one. */
const RETRY_STUCK_MS = 30_000
/** After this many timed retries, only every fifth one is used: the image may just not exist. */
const EAGER_RETRIES = 10

const placeholderStyle: CSSProperties = {
  backgroundImage: `url(${loadingIcon})`,
  backgroundRepeat: 'no-repeat',
  backgroundPosition: 'center',
  backgroundSize: 'min(4rem, 60%) auto'
}

const isAlreadyLoaded = (image: HTMLImageElement) => image.complete && image.naturalWidth > 0

/**
 * An <img> with the app's animated loading placeholder until it loads, then a short fade in.
 * Images that are already cached render straight away (no placeholder flash).
 *
 * An image that failed is retried out of sight when the connection may be back
 * (`services/recovery`), and shown once it loads. `onLoad` is only for the image itself, never
 * for its fallback.
 *
 * The placeholder is a CSS background, not an <img>, so `querySelector('img')` on the wrapper
 * still finds the real image.
 */
export const LoadingImage: FC<LoadingImageProps> = ({
  wrapperClassName,
  wrapperStyle,
  loadingClassName,
  fallbackSrc,
  fallbackClassName,
  failedMessage,
  retryLabel,
  onFailed,
  className,
  src,
  onLoad,
  onError,
  ...props
}) => {
  // Tracks which src finished, so a new src shows the placeholder again.
  const [loadedSrc, setLoadedSrc] = useState<string | undefined>(undefined)
  const [failedSrc, setFailedSrc] = useState<string | undefined>(undefined)
  const [instant, setInstant] = useState(false)
  // A new <img> asks for the same address again.
  const [attempt, setAttempt] = useState(0)
  const retryNow = useRef<() => void>(() => undefined)
  /** Holds what a retry loaded until the <img> has it. */
  const retried = useRef<HTMLImageElement | null>(null)
  const latestOnFailed = useRef(onFailed)
  useEffect(() => {
    latestOnFailed.current = onFailed
  })

  const loaded = Boolean(src) && loadedSrc === src
  const failed = Boolean(src) && failedSrc === src

  const imageRef = useCallback(
    (image: HTMLImageElement | null) => {
      if (!image || !src) return
      const cached = isAlreadyLoaded(image)
      setInstant(cached)
      if (cached) setLoadedSrc(src)
    },
    [src]
  )

  const handleLoad = (event: SyntheticEvent<HTMLImageElement>) => {
    setLoadedSrc(src)
    if (!failed) onLoad?.(event)
  }

  const handleError = (event: SyntheticEvent<HTMLImageElement>) => {
    if (failed) return
    setFailedSrc(src)
    setLoadedSrc(src)
    onError?.(event)
    if (src) onFailed?.(src)
  }

  useEffect(() => {
    if (!failed || !src) return
    let probe: HTMLImageElement | null = null
    let startedAt = 0
    let timedRetries = 0
    const drop = () => {
      if (!probe) return
      probe.onload = null
      probe.onerror = null
      probe.src = ''
      probe = null
    }
    const retry = (cause: RecoveryCause) => {
      if (cause === 'timer') {
        if (probe && Date.now() - startedAt < RETRY_STUCK_MS) return
        timedRetries += 1
        if (timedRetries > EAGER_RETRIES && timedRetries % 5 !== 0) return
      }
      drop()
      startedAt = Date.now()
      const image = new Image()
      probe = image
      image.onload = () => {
        probe = null
        retried.current = image
        setFailedSrc(undefined)
        setLoadedSrc(undefined)
        setAttempt((current) => current + 1)
      }
      image.onerror = () => {
        probe = null
        latestOnFailed.current?.(src)
      }
      image.src = src
    }
    retryNow.current = () => retry('signal')
    const stop = onRecoveryCheck(retry)
    return () => {
      stop()
      drop()
    }
  }, [failed, src])

  // A download cut by a lost connection can hang without ever failing: start it again.
  useEffect(() => {
    if (!src || loaded) return
    const restart = () => setAttempt((current) => current + 1)
    window.addEventListener('online', restart)
    return () => window.removeEventListener('online', restart)
  }, [src, loaded])

  const showsFallback = failed && Boolean(fallbackSrc)
  const showsMessage = failed && !fallbackSrc && Boolean(failedMessage)

  return (
    <div
      className={cn('relative', wrapperClassName, (!loaded || showsMessage) && loadingClassName)}
      style={loaded ? wrapperStyle : { ...placeholderStyle, ...wrapperStyle }}
    >
      <img
        key={attempt}
        {...props}
        ref={imageRef}
        src={showsFallback ? fallbackSrc : src}
        onLoad={handleLoad}
        onError={handleError}
        className={cn(
          className,
          showsFallback && fallbackClassName,
          loaded && !showsMessage ? 'opacity-100' : 'opacity-0',
          !instant && 'transition-opacity duration-200'
        )}
      />
      {showsMessage ? (
        <div className="absolute inset-0 grid place-content-center justify-items-center gap-3 p-4 text-center text-sm text-foreground/70">
          <p>{failedMessage}</p>
          {retryLabel ? (
            <Button
              type="button"
              variant="outline"
              className="text-foreground"
              // The reader turns pages and shows its bars on taps.
              onPointerDown={(event) => event.stopPropagation()}
              onPointerUp={(event) => event.stopPropagation()}
              onClick={(event) => {
                event.stopPropagation()
                retryNow.current()
              }}
            >
              {retryLabel}
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
