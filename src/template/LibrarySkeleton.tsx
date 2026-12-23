import { FC } from 'react'
import { BgBox, LeftListSkeleton, LibraryCatalogSkeleton, MainContentSkeleton } from 'components'
import { useLibraryNavigation } from 'hooks'
import { useSettingsStore } from 'stores'
import { HomeLayout } from './HomeLayout'

/** The home screen's shape before it can be drawn. The real top bar stays: it moves and closes the window. */
export const LibrarySkeleton: FC = () => {
  const { isLibraryOpen } = useLibraryNavigation()
  const asList = useSettingsStore((state) => state.libraryView === 'list')

  return (
    <HomeLayout
      side={
        asList && !isLibraryOpen
          ? {
              nav: <BgBox />,
              list: (
                <BgBox className="min-h-0 overflow-hidden">
                  <LeftListSkeleton />
                </BgBox>
              )
            }
          : undefined
      }
    >
      <BgBox className="min-h-0 overflow-hidden">
        {isLibraryOpen ? <LibraryCatalogSkeleton /> : <MainContentSkeleton />}
      </BgBox>
    </HomeLayout>
  )
}
