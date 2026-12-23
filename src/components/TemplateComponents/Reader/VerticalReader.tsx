import { ChevronDown, ChevronUp, ChevronsDown } from 'lucide-react'
import { FC, MutableRefObject, TouchEvent, WheelEvent, useCallback, useRef, useState } from 'react'
import { cn, isCoarsePointer } from 'utils'
import { LoadingImage } from 'components/Common/LoadingImage'

interface VerticalReaderPage {
  key: string
  src?: string
  alt: string
}

interface VerticalReaderProps {
  pages: VerticalReaderPage[]
  setScrollContainerRef: (node: HTMLDivElement | null) => void
  pageRefs: MutableRefObject<Array<HTMLDivElement | null>>
  onPreviousPage: () => void
  onNextPage: () => void
  /** Touch only: tap on the page. */
  onToggleControls?: () => void
  /** A page image finished loading (or failed), so the layout changed. */
  onPageLayout?: () => void
  /** A page image failed, or failed again when retried. */
  onPageFailed?: (src: string) => void
  /** Pulling past the end of the chapter. */
  onPullToNextChapter?: () => void
  hasNextChapter?: boolean
  previousPageLabel: string
  nextPageLabel: string
  noPagesLabel: string
  pageFailedLabel: string
  retryLabel: string
  pullToNextChapterLabel: string
  releaseToNextChapterLabel: string
  lastChapterLabel: string
}

/** Finger travel past the end of the chapter that opens the next one. */
const TOUCH_PULL_DISTANCE = 140
/** Accumulated wheel delta past the end of the chapter that opens the next one. */
const WHEEL_PULL_DISTANCE = 600
/** A wheel gesture counts only if it starts after this pause (ignores momentum). */
const WHEEL_GESTURE_GAP_MS = 220
const WHEEL_RESET_MS = 400

const isAtBottom = (element: HTMLElement): boolean =>
  element.scrollTop + element.clientHeight >= element.scrollHeight - 2

export const VerticalReader: FC<VerticalReaderProps> = ({
  pages,
  setScrollContainerRef,
  pageRefs,
  onPreviousPage,
  onNextPage,
  onToggleControls,
  onPageLayout,
  onPageFailed,
  onPullToNextChapter,
  hasNextChapter = false,
  previousPageLabel,
  nextPageLabel,
  noPagesLabel,
  pageFailedLabel,
  retryLabel,
  pullToNextChapterLabel,
  releaseToNextChapterLabel,
  lastChapterLabel
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null)
  // 0..1: how far past the end of the chapter the reader has pulled.
  const [pull, setPull] = useState(0)
  const touchStartYRef = useRef<number | null>(null)
  const wheelRef = useRef({ counting: false, total: 0, lastAt: 0, resetTimer: 0 })

  const setContainer = useCallback(
    (node: HTMLDivElement | null) => {
      containerRef.current = node
      setScrollContainerRef(node)
    },
    [setScrollContainerRef]
  )

  const canPull = Boolean(onPullToNextChapter)

  // At the real end of the chapter: scrolled to the bottom with the last page loaded
  // (before the images load the empty container is already "at the bottom").
  const isAtChapterEnd = (container: HTMLElement): boolean => {
    if (!isAtBottom(container) || pages.length === 0) return false
    const lastImage = pageRefs.current[pages.length - 1]?.querySelector('img')
    return !lastImage || (lastImage.complete && lastImage.naturalHeight > 0)
  }

  const finishPull = useCallback(
    (progress: number) => {
      setPull(0)
      if (progress >= 1 && hasNextChapter) onPullToNextChapter?.()
    },
    [hasNextChapter, onPullToNextChapter]
  )

  const handleTouchStart = (event: TouchEvent<HTMLDivElement>) => {
    const container = containerRef.current
    touchStartYRef.current =
      canPull && container && isAtChapterEnd(container) ? event.touches[0].clientY : null
  }

  const handleTouchMove = (event: TouchEvent<HTMLDivElement>) => {
    const container = containerRef.current
    if (!canPull || !container) return
    const y = event.touches[0].clientY
    if (!isAtChapterEnd(container)) {
      touchStartYRef.current = null
      if (pull) setPull(0)
      return
    }
    // Reached the bottom during this gesture: start measuring from here.
    if (touchStartYRef.current === null) touchStartYRef.current = y
    const distance = touchStartYRef.current - y
    setPull(distance > 0 ? Math.min(1, distance / TOUCH_PULL_DISTANCE) : 0)
  }

  const handleTouchEnd = () => {
    touchStartYRef.current = null
    if (pull > 0) finishPull(pull)
  }

  const handleWheel = (event: WheelEvent<HTMLDivElement>) => {
    const container = containerRef.current
    const wheel = wheelRef.current
    const now = Date.now()
    const gap = now - wheel.lastAt
    wheel.lastAt = now
    window.clearTimeout(wheel.resetTimer)

    if (!canPull || !container || event.deltaY <= 0 || !isAtChapterEnd(container)) {
      wheel.counting = false
      wheel.total = 0
      if (pull) setPull(0)
      return
    }

    // Momentum from the scroll that reached the bottom arrives without pauses;
    // only a new, deliberate gesture at the bottom counts.
    if (!wheel.counting) {
      if (gap < WHEEL_GESTURE_GAP_MS) return
      wheel.counting = true
      wheel.total = 0
    }

    wheel.total += event.deltaY
    const progress = Math.min(1, wheel.total / WHEEL_PULL_DISTANCE)
    if (progress >= 1) {
      wheel.counting = false
      wheel.total = 0
      finishPull(1)
      return
    }
    setPull(progress)
    wheel.resetTimer = window.setTimeout(() => {
      wheel.counting = false
      wheel.total = 0
      setPull(0)
    }, WHEEL_RESET_MS)
  }

  const indicatorLabel = !hasNextChapter
    ? lastChapterLabel
    : pull >= 1
      ? releaseToNextChapterLabel
      : pullToNextChapterLabel

  return (
    <div className="relative h-full select-none">
      <div
        ref={setContainer}
        className="h-full overflow-y-auto"
        onClick={isCoarsePointer ? onToggleControls : undefined}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        onTouchCancel={() => {
          touchStartYRef.current = null
          setPull(0)
        }}
        onWheel={handleWheel}
      >
        <div className="flex flex-col">
          {pages.map((page, index) => (
            <div
              key={page.key}
              ref={(node) => {
                pageRefs.current[index] = node
              }}
              data-page-index={index}
              className="flex w-full items-start justify-center"
            >
              <div className="w-full md:max-w-5xl">
                {page.src ? (
                  <LoadingImage
                    src={page.src}
                    alt={page.alt}
                    data-reader-zoom-source="true"
                    wrapperClassName="w-full"
                    loadingClassName="min-h-[60vh]"
                    className="block h-auto w-full object-contain"
                    onLoad={onPageLayout}
                    onError={onPageLayout}
                    onFailed={onPageFailed}
                    failedMessage={pageFailedLabel}
                    retryLabel={retryLabel}
                  />
                ) : (
                  <div className="grid h-full w-full place-items-center text-xs text-foreground/60">
                    {noPagesLabel}
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Pull past the end of the chapter to open the next one. */}
      {pull > 0 ? (
        <div className="pointer-events-none absolute inset-x-0 bottom-[calc(1.5rem+var(--cu-safe-bottom,0px))] z-20 flex justify-center">
          <div
            className={cn(
              'flex items-center gap-2 overflow-hidden rounded-full border bg-background/90 px-4 py-2 text-sm shadow-lg backdrop-blur transition-colors',
              pull >= 1 && hasNextChapter ? 'border-primary text-primary' : 'text-foreground/80'
            )}
            style={{ transform: `translateY(${(1 - pull) * 12}px)`, opacity: 0.4 + pull * 0.6 }}
          >
            <ChevronsDown className="size-4" />
            <span>{indicatorLabel}</span>
            {hasNextChapter ? (
              <span className="ml-1 h-1 w-16 overflow-hidden rounded-full bg-foreground/15">
                <span
                  className="block h-full rounded-full bg-primary"
                  style={{ width: `${Math.round(pull * 100)}%` }}
                />
              </span>
            ) : null}
          </div>
        </div>
      ) : null}

      {/* Mouse only: on touch the page scrolls natively and a tap toggles the bars. */}
      <div className="pointer-events-none absolute inset-0 z-10 flex flex-col justify-between pointer-coarse:hidden">
        <button
          type="button"
          className="pointer-events-auto flex h-14 w-full items-center justify-center text-foreground/80 transition-colors hover:bg-accent/70 hover:text-foreground"
          onClick={onPreviousPage}
          aria-label={previousPageLabel}
        >
          <ChevronUp className="size-5" />
        </button>
        <div className="w-full flex-1" />
        <button
          type="button"
          className="pointer-events-auto flex h-14 w-full items-center justify-center text-foreground/80 transition-colors hover:bg-accent/70 hover:text-foreground"
          onClick={onNextPage}
          aria-label={nextPageLabel}
        >
          <ChevronDown className="size-5" />
        </button>
      </div>
    </div>
  )
}
