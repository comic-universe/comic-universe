import { ComponentProps, FC, MouseEvent, PointerEvent, ReactNode, useEffect, useRef, useState } from 'react'
import { Button } from 'components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from 'components/ui/tooltip'
import { cn, isCoarsePointer } from 'utils'

interface IconTooltipButtonProps
  extends Omit<ComponentProps<typeof Button>, 'size' | 'variant' | 'children'> {
  label: string
  icon: ReactNode
  iconClassName?: string
}

/** How long a touch has to be held to show the label, and how long the label stays. */
const LONG_PRESS_MS = 450
const LABEL_MS = 1600

export const IconTooltipButton: FC<IconTooltipButtonProps> = ({
  label,
  icon,
  iconClassName = 'size-4',
  className = 'h-8 w-8 transition-colors hover:bg-accent/70',
  onPointerDown,
  onPointerUp,
  onPointerLeave,
  onPointerCancel,
  onClickCapture,
  onContextMenu,
  ...buttonProps
}) => {
  // Touch screens have no hover, so a long press shows the label instead (as on Android).
  // Tooltips stay closed on taps: they open on focus, and a tap focuses the button, so they
  // used to pop up (and stick) on every tap.
  const [labelOpen, setLabelOpen] = useState(false)
  const timer = useRef<number | undefined>(undefined)
  const longPressed = useRef(false)

  useEffect(() => () => window.clearTimeout(timer.current), [])

  const cancelPress = () => {
    if (!longPressed.current) window.clearTimeout(timer.current)
  }

  const touchHandlers = isCoarsePointer
    ? {
        onPointerDown: (event: PointerEvent<HTMLButtonElement>) => {
          onPointerDown?.(event)
          longPressed.current = false
          setLabelOpen(false)
          window.clearTimeout(timer.current)
          timer.current = window.setTimeout(() => {
            longPressed.current = true
            setLabelOpen(true)
            navigator.vibrate?.(10)
            timer.current = window.setTimeout(() => setLabelOpen(false), LABEL_MS)
          }, LONG_PRESS_MS)
        },
        onPointerUp: (event: PointerEvent<HTMLButtonElement>) => {
          onPointerUp?.(event)
          cancelPress()
        },
        onPointerLeave: (event: PointerEvent<HTMLButtonElement>) => {
          onPointerLeave?.(event)
          cancelPress()
        },
        onPointerCancel: (event: PointerEvent<HTMLButtonElement>) => {
          onPointerCancel?.(event)
          cancelPress()
        },
        // A long press only shows the label; it doesn't also press the button.
        onClickCapture: (event: MouseEvent<HTMLButtonElement>) => {
          if (longPressed.current) {
            longPressed.current = false
            event.preventDefault()
            event.stopPropagation()
            return
          }
          onClickCapture?.(event)
        },
        onContextMenu: (event: MouseEvent<HTMLButtonElement>) => {
          event.preventDefault()
          onContextMenu?.(event)
        }
      }
    : { onPointerDown, onPointerUp, onPointerLeave, onPointerCancel, onClickCapture, onContextMenu }

  const button = (
    <Button
      type="button"
      size="icon-sm"
      variant="ghost"
      // Touch: ~44px targets (Android's minimum is 48dp ≈ 36 CSS px here) with larger icons.
      className={cn(
        className,
        'pointer-coarse:size-11 pointer-coarse:select-none pointer-coarse:[-webkit-touch-callout:none] pointer-coarse:[&_svg]:size-5'
      )}
      aria-label={label}
      {...buttonProps}
      {...touchHandlers}
    >
      <span
        className={cn('inline-flex items-center justify-center', iconClassName, 'pointer-coarse:size-5')}
      >
        {icon}
      </span>
    </Button>
  )

  return (
    <Tooltip open={isCoarsePointer ? labelOpen : undefined}>
      <TooltipTrigger asChild>{button}</TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  )
}
