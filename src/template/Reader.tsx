import {
  HorizontalReader,
  LoadingOverlay,
  ReaderBottomBar,
  ReaderOverlayControls,
  ReaderTopBar,
  ReaderZoomWindow,
  VerticalReader
} from 'components'
import { Button } from 'components/ui/button'
import { useReaderController } from 'hooks'
import { FC } from 'react'
import { useTranslation } from 'react-i18next'

export const Reader: FC = () => {
  const { t } = useTranslation()
  const {
    chapterPagesQuery,
    isResolvingPages,
    comicName,
    chapterName,
    currentChapterAvailableLanguages,
    selectedChapterLanguage,
    autoLanguageMode,
    readingMode,
    readingDirection,
    canUseDoublePageSpread,
    isMobileViewport,
    setChapterLanguageModeAndPersist,
    setReadingModeAndPersist,
    setReadingDirectionAndPersist,
    setDoublePageSpreadAndPersist,
    onClose,
    controlsVisible,
    toggleControls,
    isTouchReader,
    mainContainerRef,
    canUseCustomZoom,
    zoomVisible,
    setZoomVisible,
    currentZoomImageKey,
    externalChapterUrl,
    openExternalChapter,
    pages,
    horizontalSlides,
    currentHorizontalSlideIndex,
    horizontalViewportWidth,
    setHorizontalViewportRef,
    goToPreviousPage,
    goToNextPage,
    verticalOrderedPages,
    setVerticalScrollContainerRef,
    verticalPageRefs,
    onVerticalPageLayout,
    onHorizontalPageLoaded,
    onPageFailed,
    retryPages,
    safePage,
    totalPages,
    goToPreviousChapter,
    goToNextChapter,
    hasPreviousChapter,
    hasNextChapter
  } = useReaderController()

  // Narrow mouse windows keep the bars inline; elsewhere they overlay the page and a tap or click toggles them.
  const showInlineBars = isMobileViewport && !isTouchReader
  // Without pages there is nothing to tap, so the bars (and the close button) stay.
  const overlayBarsVisible = controlsVisible || !pages.length

  return (
    <div className="relative flex h-full w-full select-none flex-col bg-background">
      {showInlineBars ? (
        <ReaderTopBar
          comicName={comicName}
          chapterName={chapterName}
          currentChapterAvailableLanguages={currentChapterAvailableLanguages}
          selectedChapterLanguage={selectedChapterLanguage}
          autoLanguageMode={autoLanguageMode}
          readingMode={readingMode}
          readingDirection={readingDirection}
          doublePageSpread={canUseDoublePageSpread}
          disableDoublePageSpread={isMobileViewport}
          onSelectChapterLanguage={(language) => void setChapterLanguageModeAndPersist(language)}
          onSetReadingMode={(vertical) => void setReadingModeAndPersist(vertical)}
          onSetReadingDirection={(rtl) => void setReadingDirectionAndPersist(rtl)}
          onSetDoublePageSpread={(enabled) => void setDoublePageSpreadAndPersist(enabled)}
          onClose={onClose}
        />
      ) : (
        <ReaderOverlayControls visible={overlayBarsVisible} position="top">
          <ReaderTopBar
            comicName={comicName}
            chapterName={chapterName}
            currentChapterAvailableLanguages={currentChapterAvailableLanguages}
            selectedChapterLanguage={selectedChapterLanguage}
            autoLanguageMode={autoLanguageMode}
            readingMode={readingMode}
            readingDirection={readingDirection}
            doublePageSpread={canUseDoublePageSpread}
            disableDoublePageSpread={isMobileViewport}
            onSelectChapterLanguage={(language) => void setChapterLanguageModeAndPersist(language)}
            onSetReadingMode={(vertical) => void setReadingModeAndPersist(vertical)}
            onSetReadingDirection={(rtl) => void setReadingDirectionAndPersist(rtl)}
            onSetDoublePageSpread={(enabled) => void setDoublePageSpreadAndPersist(enabled)}
            onClose={onClose}
          />
        </ReaderOverlayControls>
      )}

      <div
        ref={mainContainerRef}
        className="relative min-h-0 flex-1 overflow-hidden bg-background"
        onContextMenu={(event) => {
          if (!canUseCustomZoom) return
          event.preventDefault()
          setZoomVisible((current) => !current)
        }}
      >
        <LoadingOverlay
          isLoading={chapterPagesQuery.isLoading || isResolvingPages}
          message={t('reader.loadingPages')}
        />

        {canUseCustomZoom ? (
          <ReaderZoomWindow
            containerRef={mainContainerRef}
            visible={zoomVisible}
            imageKey={currentZoomImageKey}
          />
        ) : null}

        {chapterPagesQuery.isError && !externalChapterUrl ? (
          <div className="grid h-full place-content-center justify-items-center gap-3 px-4 text-center">
            <p className="text-sm text-destructive/90">{t('reader.failedToLoadPages')}</p>
            <Button type="button" variant="outline" onClick={retryPages}>
              {t('reader.tryAgain')}
            </Button>
          </div>
        ) : null}

        {!chapterPagesQuery.isLoading && !isResolvingPages && !chapterPagesQuery.isError && !pages.length && externalChapterUrl ? (
          <div className="grid h-full place-items-center gap-3 px-4 text-center">
            <p className="text-sm text-foreground/70">{t('reader.externalChapter')}</p>
            <Button type="button" onClick={openExternalChapter}>
              {t('reader.openExternalChapter')}
            </Button>
          </div>
        ) : null}

        {!chapterPagesQuery.isLoading && !isResolvingPages && !chapterPagesQuery.isError && !pages.length && !externalChapterUrl ? (
          <div className="grid h-full place-items-center text-sm text-foreground/70">
            {t('reader.noPages')}
          </div>
        ) : null}

        {pages.length ? (
          readingMode === 'horizontal' ? (
            <HorizontalReader
              slides={horizontalSlides}
              currentSlideIndex={currentHorizontalSlideIndex}
              readingDirection={readingDirection}
              viewportWidth={horizontalViewportWidth}
              setViewportRef={setHorizontalViewportRef}
              onPreviousPage={goToPreviousPage}
              onNextPage={goToNextPage}
              onToggleControls={toggleControls}
              onPageLoaded={onHorizontalPageLoaded}
              previousPageLabel={t('reader.previousPage')}
              nextPageLabel={t('reader.nextPage')}
              noPagesLabel={t('reader.noPages')}
              pageFailedLabel={t('reader.pageFailed')}
              retryLabel={t('reader.tryAgain')}
              onPageFailed={onPageFailed}
            />
          ) : (
            <VerticalReader
              pages={verticalOrderedPages}
              setScrollContainerRef={setVerticalScrollContainerRef}
              pageRefs={verticalPageRefs}
              onPreviousPage={goToPreviousPage}
              onNextPage={goToNextPage}
              onToggleControls={toggleControls}
              onPageLayout={onVerticalPageLayout}
              onPullToNextChapter={goToNextChapter}
              hasNextChapter={hasNextChapter}
              previousPageLabel={t('reader.previousPage')}
              nextPageLabel={t('reader.nextPage')}
              noPagesLabel={t('reader.noPages')}
              pageFailedLabel={t('reader.pageFailed')}
              retryLabel={t('reader.tryAgain')}
              onPageFailed={onPageFailed}
              pullToNextChapterLabel={t('reader.pullToNextChapter')}
              releaseToNextChapterLabel={t('reader.releaseToNextChapter')}
              lastChapterLabel={t('reader.lastChapter')}
            />
          )
        ) : null}
      </div>

      {showInlineBars ? (
        <ReaderBottomBar
          chapterName={chapterName}
          currentPage={safePage}
          totalPages={totalPages || 1}
          onPreviousChapter={goToPreviousChapter}
          onNextChapter={goToNextChapter}
          hasPreviousChapter={hasPreviousChapter}
          hasNextChapter={hasNextChapter}
        />
      ) : (
        <ReaderOverlayControls visible={overlayBarsVisible} position="bottom">
          <ReaderBottomBar
            chapterName={chapterName}
            currentPage={safePage}
            totalPages={totalPages || 1}
            onPreviousChapter={goToPreviousChapter}
            onNextChapter={goToNextChapter}
            hasPreviousChapter={hasPreviousChapter}
            hasNextChapter={hasNextChapter}
          />
        </ReaderOverlayControls>
      )}
    </div>
  )
}
