import { FC } from 'react'
import { BgBox, LeftListSkeleton, MainContentSkeleton, TopBar } from 'components'

/** The home screen's shape before it can be drawn. The real top bar stays: it moves and closes the window. */
export const LibrarySkeleton: FC = () => (
  <div className="grid size-full grid-cols-1 grid-rows-[calc(3.5rem+var(--cu-safe-top,0px))_minmax(0,1fr)] gap-px md:grid-cols-[15rem_minmax(0,1fr)] md:grid-rows-[calc(3.5rem+var(--cu-safe-top,0px))_3.5rem_minmax(0,1fr)]">
    <TopBar className="col-start-1 row-start-1 md:col-span-2" />
    <BgBox className="hidden md:col-start-1 md:row-start-2 md:block" />
    <BgBox className="hidden min-h-0 overflow-hidden md:col-start-1 md:row-start-3 md:block">
      <LeftListSkeleton />
    </BgBox>
    <BgBox className="col-start-1 row-start-2 min-h-0 overflow-hidden md:col-start-2 md:row-span-2 md:row-start-2">
      <MainContentSkeleton />
    </BgBox>
  </div>
)
