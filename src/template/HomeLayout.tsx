import { FC, ReactNode } from 'react'
import { TopBar } from 'components'
import { cn } from 'utils'

/** The home screen's frame: the top bar, the list on the left where it's used, and the rest. */
export const HomeLayout: FC<{
  /** The left column on wide windows; without it `children` take the whole width. */
  side?: { nav: ReactNode; list: ReactNode }
  children: ReactNode
}> = ({ side, children }) => (
  <div
    className={cn(
      'grid size-full grid-cols-1 grid-rows-[calc(3.5rem+var(--cu-safe-top,0px))_minmax(0,1fr)] gap-px',
      side &&
        'md:grid-cols-[15rem_minmax(0,1fr)] md:grid-rows-[calc(3.5rem+var(--cu-safe-top,0px))_3.5rem_minmax(0,1fr)]'
    )}
  >
    <TopBar className={cn('col-start-1 row-start-1', side && 'md:col-span-2')} />
    {side ? (
      <>
        <div className="hidden min-w-0 md:col-start-1 md:row-start-2 md:grid">{side.nav}</div>
        <div className="hidden min-h-0 min-w-0 md:col-start-1 md:row-start-3 md:grid">{side.list}</div>
      </>
    ) : null}
    <div
      className={cn(
        'col-start-1 row-start-2 grid min-h-0 min-w-0',
        side && 'md:col-start-2 md:row-span-2 md:row-start-2'
      )}
    >
      {children}
    </div>
  </div>
)
