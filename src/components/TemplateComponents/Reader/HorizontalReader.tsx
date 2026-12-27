import { FC, PointerEvent, useRef } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { isCoarsePointer } from 'utils'
import { LoadingImage } from 'components/Common/LoadingImage'

const SWIPE_DISTANCE_RATIO = 0.18
const SWIPE_VELOCITY_PX_PER_MS = 0.45
const TAP_MAX_MOVE_PX = 10
const TAP_MAX_MS = 350
const TAP_EDGE_RATIO = 0.3

export interface HorizontalReaderPage {
  key: string
  src?: string
  alt: string
  originalIndex: number
}

export interface HorizontalReaderSlide {
  key: string
  pages: HorizontalReaderPage[]
}

interface HorizontalReaderProps {
  slides: HorizontalReaderSlide[]
  currentSlideIndex: number
  readingDirection: 'ltr' | 'rtl'
  viewportWidth: number
  setViewportRef: (node: HTMLDivElement | null) => void
  onPreviousPage: () => void
  onNextPage: () => void
  /** Tap in the middle of the page, or click on it. */
  onToggleControls?: () => void
  previousPageLabel: string
  nextPageLabel: string
  noPagesLabel: string
  pageFailedLabel: string
  retryLabel: string
  /** A page image loaded: its place in the chapter and its size. */
  onPageLoaded?: (index: number, width: number, height: number) => void
  /** A page image failed, or failed again when retried. */
  onPageFailed?: (src: string) => void
}

export const HorizontalReader: FC<HorizontalReaderProps> = ({
  slides,
  currentSlideIndex,
  readingDirection,
  viewportWidth,
  setViewportRef,
  onPreviousPage,
  onNextPage,
  onToggleControls,
  previousPageLabel,
  nextPageLabel,
  noPagesLabel,
  pageFailedLabel,
  retryLabel,
  onPageLoaded,
  onPageFailed
}) => {
  const renderedSlides = readingDirection === 'rtl' ? [...slides].reverse() : slides
  const displaySlideIndex =
    readingDirection === 'rtl' ? Math.max(0, renderedSlides.length - 1 - currentSlideIndex) : currentSlideIndex
  const baseOffset = -displaySlideIndex * viewportWidth

  // Touch: the track follows the finger (written straight to the DOM so a drag doesn't re-render
  // every page), then snaps to the next/previous page or back.
  const trackRef = useRef<HTMLDivElement>(null)
  const gestureRef = useRef<{ x: number; y: number; t: number; axis: 'x' | 'y' | null } | null>(null)

  // Physical direction: in RTL the next page sits to the left, matching the arrow keys.
  const goLeft = readingDirection === 'rtl' ? onNextPage : onPreviousPage
  const goRight = readingDirection === 'rtl' ? onPreviousPage : onNextPage

  const setTrackOffset = (dx: number | null) => {
    const track = trackRef.current
    if (!track) return
    track.style.transitionDuration = dx === null ? '' : '0ms'
    track.style.transform = `translate3d(${baseOffset + (dx ?? 0)}px,0,0)`
  }

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.pointerType !== 'touch' || !event.isPrimary) return
    gestureRef.current = { x: event.clientX, y: event.clientY, t: event.timeStamp, axis: null }
  }

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const gesture = gestureRef.current
    if (!gesture || !event.isPrimary) return
    const dx = event.clientX - gesture.x
    const dy = event.clientY - gesture.y
    if (!gesture.axis && Math.hypot(dx, dy) > TAP_MAX_MOVE_PX) {
      gesture.axis = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y'
      if (gesture.axis === 'x') event.currentTarget.setPointerCapture(event.pointerId)
    }
    if (gesture.axis === 'x') setTrackOffset(dx)
  }

  const onPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    const gesture = gestureRef.current
    gestureRef.current = null
    if (!gesture || !event.isPrimary) return
    const dx = event.clientX - gesture.x
    const dy = event.clientY - gesture.y
    const elapsed = Math.max(1, event.timeStamp - gesture.t)

    if (gesture.axis === 'x') {
      setTrackOffset(null)
      const flung = Math.abs(dx) / elapsed > SWIPE_VELOCITY_PX_PER_MS
      if (Math.abs(dx) > viewportWidth * SWIPE_DISTANCE_RATIO || flung) {
        if (dx < 0) goRight()
        else goLeft()
      }
      return
    }

    if (gesture.axis === null && Math.hypot(dx, dy) <= TAP_MAX_MOVE_PX && elapsed <= TAP_MAX_MS) {
      const bounds = event.currentTarget.getBoundingClientRect()
      const ratio = (event.clientX - bounds.left) / bounds.width
      if (ratio < TAP_EDGE_RATIO) goLeft()
      else if (ratio > 1 - TAP_EDGE_RATIO) goRight()
      else onToggleControls?.()
    }
  }

  const onPointerCancel = () => {
    if (gestureRef.current?.axis === 'x') setTrackOffset(null)
    gestureRef.current = null
  }

  return (
    <div
      ref={setViewportRef}
      className="relative h-full select-none overflow-hidden pointer-coarse:touch-none"
      onPointerDown={isCoarsePointer ? onPointerDown : undefined}
      onPointerMove={isCoarsePointer ? onPointerMove : undefined}
      onPointerUp={isCoarsePointer ? onPointerUp : undefined}
      onPointerCancel={isCoarsePointer ? onPointerCancel : undefined}
    >
      <div
        ref={trackRef}
        className="flex h-full transition-transform duration-300 ease-out will-change-transform"
        style={{ transform: `translate3d(${baseOffset}px,0,0)` }}
        // Touch has its own tap zones (onPointerUp).
        onClick={isCoarsePointer ? undefined : onToggleControls}
      >
        {renderedSlides.map((slide) => {
          const slideIsDouble = slide.pages.length === 2
          return (
            <div
              key={slide.key}
              className={`flex h-full w-full shrink-0 items-center justify-center ${
                slideIsDouble ? 'gap-0 px-0' : 'gap-2 px-3'
              }`}
            >
              {slide.pages.map((page, index) => (
                <div
                  key={`${slide.key}-${page.key}`}
                  className={`flex h-full min-w-0 items-center ${
                    slideIsDouble
                      ? index === 0
                        ? 'w-1/2 shrink-0 justify-end'
                        : 'w-1/2 shrink-0 justify-start'
                      : 'flex-1 justify-center'
                  }`}
                >
                  {page.src ? (
                    <LoadingImage
                      src={page.src}
                      alt={page.alt}
                      data-reader-zoom-source="true"
                      onLoad={({ currentTarget: { naturalWidth, naturalHeight } }) =>
                        onPageLoaded?.(page.originalIndex, naturalWidth, naturalHeight)
                      }
                      onFailed={onPageFailed}
                      failedMessage={pageFailedLabel}
                      retryLabel={retryLabel}
                      wrapperClassName={
                        slideIsDouble ? 'flex h-full min-w-[8rem]' : 'flex h-full w-full justify-center'
                      }
                      className={slideIsDouble ? 'h-full w-auto object-contain' : 'h-full w-full object-contain'}
                    />
                  ) : (
                    <div className="grid h-full w-full place-items-center text-xs text-foreground/60">
                      {noPagesLabel}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )
        })}
      </div>

      {/* Mouse only: touch uses the swipe and tap zones above. */}
      <div className="pointer-events-none absolute inset-0 z-10 flex justify-between pointer-coarse:hidden">
        <button
          type="button"
          className="pointer-events-auto flex h-full w-16 items-center justify-center text-foreground/80 transition-colors hover:bg-accent/70 hover:text-foreground"
          onClick={onPreviousPage}
          aria-label={previousPageLabel}
        >
          <ChevronLeft className="size-6" />
        </button>
        <div className="h-full flex-1" />
        <button
          type="button"
          className="pointer-events-auto flex h-full w-16 items-center justify-center text-foreground/80 transition-colors hover:bg-accent/70 hover:text-foreground"
          onClick={onNextPage}
          aria-label={nextPageLabel}
        >
          <ChevronRight className="size-6" />
        </button>
      </div>
    </div>
  )
}
