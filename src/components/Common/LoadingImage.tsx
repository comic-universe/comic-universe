import { CSSProperties, FC, ImgHTMLAttributes, SyntheticEvent, useCallback, useState } from 'react'
import { loadingIcon } from 'assets'
import { cn } from 'utils'

interface LoadingImageProps extends ImgHTMLAttributes<HTMLImageElement> {
  /** Classes for the wrapper that holds the image and the loading placeholder. */
  wrapperClassName?: string
  wrapperStyle?: CSSProperties
  /** Extra classes for the wrapper while the image is loading (e.g. a min-height). */
  loadingClassName?: string
  /** Shown instead if the image fails to load. */
  fallbackSrc?: string
}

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
 * The placeholder is a CSS background, not an <img>, so `querySelector('img')` on the wrapper
 * still finds the real image.
 */
export const LoadingImage: FC<LoadingImageProps> = ({
  wrapperClassName,
  wrapperStyle,
  loadingClassName,
  fallbackSrc,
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
    onLoad?.(event)
  }

  const handleError = (event: SyntheticEvent<HTMLImageElement>) => {
    setFailedSrc(src)
    setLoadedSrc(src)
    onError?.(event)
  }

  const loaded = Boolean(src) && loadedSrc === src
  const failed = Boolean(src) && failedSrc === src
  const effectiveSrc = failed && fallbackSrc ? fallbackSrc : src

  return (
    <div
      className={cn('relative', wrapperClassName, !loaded && loadingClassName)}
      style={loaded ? wrapperStyle : { ...placeholderStyle, ...wrapperStyle }}
    >
      <img
        {...props}
        ref={imageRef}
        src={effectiveSrc}
        onLoad={handleLoad}
        onError={handleError}
        className={cn(
          className,
          loaded ? 'opacity-100' : 'opacity-0',
          !instant && 'transition-opacity duration-200'
        )}
      />
    </div>
  )
}
