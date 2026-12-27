import {
  Dispatch,
  MouseEvent,
  PointerEvent,
  SetStateAction,
  UIEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState
} from 'react'
import { useQueryClient } from '@tanstack/react-query'
import {
  type SortingState,
  flexRender,
  getCoreRowModel,
  getSortedRowModel,
  useReactTable
} from '@tanstack/react-table'
import { useTranslation } from 'react-i18next'
import { ScrollArea } from 'components/ui/scroll-area'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from 'components/ui/table'
import { useLingering } from 'hooks'
import { dbDelete, dbFind, dbUpsert, restQueryKeys, type DbRecord, type ResolvedChapterRecord } from 'services'
import { cn, isCoarsePointer } from 'utils'
import { MainContentChapterTableBulkActions } from './MainContentChapterTableBulkActions'
import { buildChapterColumns } from './MainContentChapterTableColumns'
import { type ChapterRowModel, mapChapterToRow } from './MainContentChapterTableModel'

/** The checkbox column closes in 200ms (`cu-column-close`), starting a few frames late on long lists. */
const SELECTION_COLUMN_MS = 350

interface MainContentChapterTableProps {
  entityId: string
  chapters: Array<ResolvedChapterRecord>
  progressByChapterId: Map<string, number>
  pendingOfflineChapterIds: Set<string>
  /** Chapters from files, kept in the downloads. */
  keptChapterIds: Set<string>
  selectedIds: Set<string>
  setSelectedIds: Dispatch<SetStateAction<Set<string>>>
  isSelectionMode: boolean
  onExitSelectionMode: () => void
  onOpenChapter: (chapterId: string) => void
  onMakeSelectedOffline: (chapterIds: string[]) => void | Promise<void>
}

const INITIAL_VISIBLE_ROWS = 80
const LOAD_MORE_STEP = 60
const SCROLL_THRESHOLD_PX = 240
const LONG_PRESS_MS = 450
const LONG_PRESS_MOVE_TOLERANCE_PX = 10
type ReadProgressRecordData = {
  chapterId?: string
  comicId?: string
  page?: number
  totalPages?: number
  [key: string]: unknown
}

export const MainContentChapterTable = ({
  entityId,
  chapters,
  progressByChapterId,
  pendingOfflineChapterIds,
  keptChapterIds,
  selectedIds,
  setSelectedIds,
  isSelectionMode,
  onExitSelectionMode,
  onOpenChapter,
  onMakeSelectedOffline
}: MainContentChapterTableProps) => {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const [isUpdatingReadState, setIsUpdatingReadState] = useState(false)
  const [sorting, setSorting] = useState<SortingState>([{ id: 'chapterNumber', desc: false }])
  const [visibleRowCount, setVisibleRowCount] = useState(INITIAL_VISIBLE_ROWS)
  const [isMobileViewport, setIsMobileViewport] = useState(false)

  const rows = useMemo<ChapterRowModel[]>(
    () => chapters.map((chapter) => mapChapterToRow(chapter, progressByChapterId, pendingOfflineChapterIds, keptChapterIds)),
    [chapters, progressByChapterId, pendingOfflineChapterIds, keptChapterIds]
  )

  const selectedIdList = useMemo(() => Array.from(selectedIds), [selectedIds])
  const hasSelection = selectedIds.size > 0
  const showSelectionColumn = isSelectionMode || hasSelection
  // Stays while it closes, so the chapters slide back instead of jumping.
  const selectionColumnMounted = useLingering(showSelectionColumn, SELECTION_COLUMN_MS)

  const updateReadState = useCallback(async (chapterIds: string[], read: boolean) => {
    if (!chapterIds.length) return
    setIsUpdatingReadState(true)
    const readProgressQueryKey = restQueryKeys.dbFind('read_progress', 'comicId', entityId, 5000)
    const previousReadProgress =
      queryClient.getQueryData<Array<DbRecord<ReadProgressRecordData>>>(readProgressQueryKey) ?? []
    try {
      if (read) {
        const persistedRecords = await Promise.all(
          chapterIds.map((chapterId) =>
            dbUpsert(
              'read_progress',
              {
                chapterId,
                comicId: entityId,
                page: 100,
                totalPages: 100
              },
              chapterId
            )
          )
        )

        queryClient.setQueryData<Array<DbRecord<ReadProgressRecordData>>>(readProgressQueryKey, (current) => {
          const next = new Map((current ?? []).map((record) => [record.id, record]))
          for (const record of persistedRecords) {
            next.set(record.id, record as DbRecord<ReadProgressRecordData>)
          }
          return [...next.values()]
        })
      } else {
        const recordsToDelete = await Promise.all(
          chapterIds.map(async (chapterId) => {
            const existing = await dbFind('read_progress', 'chapterId', chapterId, 1)
            const recordId = existing[0]?.id
            if (recordId) {
              await dbDelete('read_progress', recordId)
            }
            return recordId
          })
        )

        const deletedIds = new Set(recordsToDelete.filter((id): id is string => Boolean(id)))
        queryClient.setQueryData<Array<DbRecord<ReadProgressRecordData>>>(readProgressQueryKey, (current) =>
          (current ?? []).filter((record) => !deletedIds.has(record.id))
        )
      }

      await queryClient.invalidateQueries({
        queryKey: readProgressQueryKey
      })
      setSelectedIds((current) => {
        const next = new Set(current)
        chapterIds.forEach((id) => next.delete(id))
        return next
      })
    } catch (error) {
      queryClient.setQueryData(readProgressQueryKey, previousReadProgress)
      throw error
    } finally {
      setIsUpdatingReadState(false)
    }
  }, [entityId, queryClient, setSelectedIds])

  const runBulkReadStateUpdate = useCallback(async (read: boolean) => {
    if (!selectedIdList.length) return
    const targetIds = [...selectedIdList]
    setSelectedIds(new Set())
    onExitSelectionMode()
    await updateReadState(targetIds, read)
  }, [onExitSelectionMode, selectedIdList, setSelectedIds, updateReadState])

  const columns = useMemo(
    () =>
      buildChapterColumns({
        selectionColumn: showSelectionColumn ? 'open' : selectionColumnMounted ? 'closing' : 'none',
        selectedIds,
        setSelectedIds,
        updateReadState,
        t
      }),
    [showSelectionColumn, selectionColumnMounted, selectedIds, t, updateReadState]
  )

  const table = useReactTable({
    data: rows,
    columns,
    state: { sorting },
    onSortingChange: setSorting,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel()
  })

  const sortedRows = table.getRowModel().rows
  const renderedRows = useMemo(
    () => sortedRows.slice(0, Math.min(visibleRowCount, sortedRows.length)),
    [sortedRows, visibleRowCount]
  )
  const canLoadMore = renderedRows.length < sortedRows.length

  useEffect(() => {
    setVisibleRowCount(INITIAL_VISIBLE_ROWS)
  }, [entityId, sorting, rows.length])

  useEffect(() => {
    const media = window.matchMedia('(max-width: 768px)')
    const applyMatch = () => setIsMobileViewport(media.matches)

    applyMatch()
    media.addEventListener('change', applyMatch)

    return () => {
      media.removeEventListener('change', applyMatch)
    }
  }, [])

  const loadMoreRows = useCallback(() => {
    setVisibleRowCount((current) => Math.min(current + LOAD_MORE_STEP, sortedRows.length))
  }, [sortedRows.length])

  const onContainerScroll = useCallback(
    (event: UIEvent<HTMLDivElement>) => {
      if (!canLoadMore) return
      const target = event.currentTarget
      if (target.scrollTop + target.clientHeight >= target.scrollHeight - SCROLL_THRESHOLD_PX) {
        loadMoreRows()
      }
    },
    [canLoadMore, loadMoreRows]
  )

  // Touch: long-press a row to select it (which enters selection mode).
  const longPressRef = useRef<{ timer: number; x: number; y: number } | null>(null)
  const suppressNextClickRef = useRef(false)

  const cancelLongPress = useCallback(() => {
    if (longPressRef.current) window.clearTimeout(longPressRef.current.timer)
    longPressRef.current = null
  }, [])

  useEffect(() => cancelLongPress, [cancelLongPress])

  const handleRowPointerDown = useCallback(
    (event: PointerEvent<HTMLTableRowElement>, chapterId: string) => {
      if (event.pointerType !== 'touch') return
      // A long-press may or may not be followed by a click (WebView usually skips it), so the
      // suppression only lasts until the next gesture starts.
      suppressNextClickRef.current = false
      if ((event.target as HTMLElement).closest('button, a, input, label, [role="button"]')) return
      cancelLongPress()
      const timer = window.setTimeout(() => {
        longPressRef.current = null
        suppressNextClickRef.current = true
        navigator.vibrate?.(12)
        setSelectedIds((current) => new Set(current).add(chapterId))
      }, LONG_PRESS_MS)
      longPressRef.current = { timer, x: event.clientX, y: event.clientY }
    },
    [cancelLongPress, setSelectedIds]
  )

  const handleRowPointerMove = useCallback(
    (event: PointerEvent<HTMLTableRowElement>) => {
      const press = longPressRef.current
      if (!press) return
      if (
        Math.abs(event.clientX - press.x) > LONG_PRESS_MOVE_TOLERANCE_PX ||
        Math.abs(event.clientY - press.y) > LONG_PRESS_MOVE_TOLERANCE_PX
      ) {
        cancelLongPress()
      }
    },
    [cancelLongPress]
  )

  const handleRowClick = useCallback(
    (event: MouseEvent<HTMLTableRowElement>, chapterId: string) => {
      if (suppressNextClickRef.current) {
        suppressNextClickRef.current = false
        return
      }
      const target = event.target as HTMLElement
      if (target.closest('button, a, input, label, [role="button"], [role="checkbox"]')) return

      if (isSelectionMode) {
        setSelectedIds((current) => {
          const next = new Set(current)
          if (next.has(chapterId)) next.delete(chapterId)
          else next.add(chapterId)
          return next
        })
        return
      }

      // Desktop opens on double-click; touch screens (any width) and narrow windows on tap.
      if (!isMobileViewport && !isCoarsePointer) return
      onOpenChapter(chapterId)
    },
    [isMobileViewport, isSelectionMode, onOpenChapter, setSelectedIds]
  )

  return (
    <ScrollArea className="min-h-0 min-w-0 overflow-hidden" onViewportScroll={onContainerScroll}>
      <div
        className={cn(
          'sticky top-0 z-20 overflow-hidden transition-all duration-250 ease-out',
          hasSelection
            ? 'max-h-20 translate-y-0 opacity-100'
            : 'max-h-0 -translate-y-1 opacity-0 pointer-events-none'
        )}
      >
        <MainContentChapterTableBulkActions
          selectedCount={selectedIds.size}
          isUpdating={isUpdatingReadState}
          clearSelection={() => {
            setSelectedIds(new Set())
            onExitSelectionMode()
          }}
          makeSelectedOffline={() => void onMakeSelectedOffline(selectedIdList)}
          markSelectedRead={() => void runBulkReadStateUpdate(true)}
          markSelectedUnread={() => void runBulkReadStateUpdate(false)}
          t={t}
        />
      </div>

      {/* The table's 1px gaps also go around it: the outer ones are left out of view. */}
      <div className="-mx-px">
        <Table className="table-fixed border-separate border-spacing-x-[1px] border-spacing-y-0 bg-transparent">
          <TableHeader className="[&_tr]:border-0">
            {table.getHeaderGroups().map((headerGroup) => (
              <TableRow key={headerGroup.id} className="border-0 bg-transparent hover:bg-transparent">
                {headerGroup.headers.map((header) => (
                  <TableHead
                    key={header.id}
                    style={{ width: header.getSize() !== 150 ? header.getSize() : undefined }}
                    className={cn(
                      'h-10 border-0 border-b border-border/40 bg-background px-1',
                      header.column.id === 'select' &&
                        cn('px-0', showSelectionColumn ? 'cu-column-open' : 'cu-column-close'),
                      header.column.id === 'progress' ? 'text-right' : ''
                    )}
                  >
                    {header.isPlaceholder
                      ? null
                      : flexRender(header.column.columnDef.header, header.getContext())}
                  </TableHead>
                ))}
              </TableRow>
            ))}
          </TableHeader>
          <TableBody>
            {renderedRows.length ? (
              renderedRows.map((row) => {
                const isSelected = selectedIds.has(row.original.id)
                return (
                  <TableRow
                    key={row.id}
                    data-state={isSelected ? 'selected' : undefined}
                    className="group border-0 bg-transparent hover:bg-transparent data-[state=selected]:bg-transparent pointer-coarse:select-none pointer-coarse:[-webkit-touch-callout:none]"
                    onClick={(event) => handleRowClick(event, row.original.id)}
                    onPointerDown={(event) => handleRowPointerDown(event, row.original.id)}
                    onPointerMove={handleRowPointerMove}
                    onPointerUp={cancelLongPress}
                    onPointerCancel={cancelLongPress}
                    onContextMenu={(event) => {
                      if (isCoarsePointer) event.preventDefault()
                    }}
                    onDoubleClick={() => {
                      if (isSelectionMode) return
                      onOpenChapter(row.original.id)
                    }}
                    onKeyDown={(event) => {
                      if (event.key !== 'Enter' && event.key !== ' ') return
                      event.preventDefault()
                      if (isSelectionMode) {
                        setSelectedIds((current) => {
                          const next = new Set(current)
                          if (next.has(row.original.id)) next.delete(row.original.id)
                          else next.add(row.original.id)
                          return next
                        })
                        return
                      }
                      if (event.key === 'Enter') {
                        event.preventDefault()
                        onOpenChapter(row.original.id)
                      }
                    }}
                    tabIndex={0}
                  >
                    {row.getVisibleCells().map((cell) => (
                      <TableCell
                        key={cell.id}
                        className={cn(
                          'h-11 border-0 bg-background px-1 transition-colors duration-200 group-hover:bg-accent/40 pointer-coarse:h-13 pointer-coarse:group-active:bg-accent/40',
                          isSelected && 'pointer-coarse:bg-accent/25',
                          cell.column.id === 'select' && 'px-0'
                        )}
                      >
                        {flexRender(cell.column.columnDef.cell, cell.getContext())}
                      </TableCell>
                    ))}
                  </TableRow>
                )
              })
            ) : (
              <TableRow>
                <TableCell
                  colSpan={columns.length}
                  className="h-20 border-0 bg-background text-center text-muted-foreground"
                >
                  {t('mainContent.chapterTable.empty')}
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </div>
      {canLoadMore ? (
        <div className="mt-px bg-background px-2 py-1.5 text-center text-xs text-muted-foreground">
          {renderedRows.length}/{sortedRows.length}
        </div>
      ) : null}
      {/* The last chapters scroll clear of the system's navigation bar. */}
      <div aria-hidden className="h-[var(--cu-safe-bottom,0px)]" />
    </ScrollArea>
  )
}
