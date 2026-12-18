import { FC } from 'react'
import { useTranslation } from 'react-i18next'
import { LeftList, LeftNav } from 'components'
import { useAppStore } from 'stores'
import { cn } from 'utils'

const SLIDE_MS = 200

interface MobileLibraryDrawerProps {
  selectedWorkId: string | null
  onSelectWork: (workId: string | null) => void
}

/**
 * Portrait library drawer.
 *
 * - Its own component, so opening/closing re-renders only the drawer, not the home screen
 *   (re-rendering the chapter table delayed the slide's start).
 * - Always painted, just moved off-screen (and `inert`) when closed: with `visibility: hidden`
 *   its first paint (layout, raster, cover decodes) happened on the first open, so that slide
 *   was mostly over before its first frame, and the covers popped in after it.
 */
export const MobileLibraryDrawer: FC<MobileLibraryDrawerProps> = ({ selectedWorkId, onSelectWork }) => {
  const { t } = useTranslation()
  const isOpen = useAppStore((state) => state.isMobileListOpen)
  const setOpen = useAppStore((state) => state.setMobileListOpen)

  return (
    <div className={cn('fixed inset-0 z-40 md:hidden', !isOpen && 'pointer-events-none')}>
      <button
        type="button"
        tabIndex={isOpen ? 0 : -1}
        aria-hidden={!isOpen}
        aria-label={t('home.closeComicList')}
        className={cn(
          'absolute inset-0 bg-black/50 transition-opacity duration-200',
          isOpen ? 'opacity-100' : 'opacity-0'
        )}
        onClick={() => setOpen(false)}
      />

      <aside
        inert={!isOpen}
        className={cn(
          'relative h-full w-[85vw] max-w-[20rem] border-r border-border/50 bg-background',
          'transition-transform duration-200 ease-out will-change-transform',
          isOpen ? 'translate-x-0' : '-translate-x-full'
        )}
      >
        <div className="grid h-full grid-rows-[calc(3.5rem+var(--cu-safe-top,0px))_minmax(0,1fr)] gap-px">
          <LeftNav className="row-start-1 self-end" onNavigate={() => setOpen(false)} />
          <LeftList
            className="row-start-2 min-h-0"
            selectedWorkId={selectedWorkId}
            onSelectWork={(workId) => {
              if (!isOpen || workId === selectedWorkId) {
                // Automatic (launch) selection, or nothing to swap: no animation to protect.
                onSelectWork(workId)
                setOpen(false)
                return
              }
              // Rendering the new comic is heavy: let the drawer slide out first.
              setOpen(false)
              window.setTimeout(() => onSelectWork(workId), SLIDE_MS)
            }}
          />
        </div>
      </aside>
    </div>
  )
}
