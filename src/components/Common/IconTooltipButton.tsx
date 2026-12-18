import { ComponentProps, FC, ReactNode } from 'react'
import { Button } from 'components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from 'components/ui/tooltip'
import { cn, isCoarsePointer } from 'utils'

interface IconTooltipButtonProps
  extends Omit<ComponentProps<typeof Button>, 'size' | 'variant' | 'children'> {
  label: string
  icon: ReactNode
  iconClassName?: string
}

export const IconTooltipButton: FC<IconTooltipButtonProps> = ({
  label,
  icon,
  iconClassName = 'size-4',
  className = 'h-8 w-8 transition-colors hover:bg-accent/70',
  ...buttonProps
}) => {
  const button = (
    <Button
      type="button"
      size="icon-sm"
      variant="ghost"
      // Touch: ~44px targets (Android's minimum is 48dp ≈ 36 CSS px here) with larger icons.
      className={cn(className, 'pointer-coarse:size-11 pointer-coarse:[&_svg]:size-5')}
      aria-label={label}
      {...buttonProps}
    >
      <span
        className={cn('inline-flex items-center justify-center', iconClassName, 'pointer-coarse:size-5')}
      >
        {icon}
      </span>
    </Button>
  )

  // Tooltips open on focus, and a tap focuses the button: on touch they popped up (and stuck)
  // on every tap. The label stays available as aria-label.
  if (isCoarsePointer) return button

  return (
    <Tooltip>
      <TooltipTrigger asChild>{button}</TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  )
}
