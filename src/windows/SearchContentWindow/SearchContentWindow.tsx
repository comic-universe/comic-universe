import { FC, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { AlertTriangle, Loader2, Search, X } from 'lucide-react'
import { Input } from 'components/ui/input'
import { Button } from 'components/ui/button'
import { Skeleton } from 'components/ui/skeleton'
import {
  useDbFindQuery,
  useDbListQuery,
  useDbUpsertMutation,
  useLibraryComicQuery,
  useLibraryListQuery,
  restQueryKeys
} from 'services'
import { syncAccount } from 'services/librarySync'
import {
  addSearchResultToDatabase,
  listInstalledPlugins,
  loadSearchResultDetails,
  PluginSearchError,
  PluginRecordData,
  searchByPlugins,
  type AddToDatabaseProgress,
  type SearchResultDetails,
  type SearchResultItem
} from './pluginApi'
import { SearchPluginFilters } from './SearchPluginFilters'
import { SearchResultCard } from './SearchResultCard'
import { SearchResultDetailsPanel } from './SearchResultDetailsPanel'

export interface SearchContentWindowProps extends Record<string, unknown> {
  closeSelf?: () => void
  targetComicId?: string
}

// Saved as the turned-off plugins (not the turned-on ones) so newly installed plugins start enabled.
const SEARCH_PREFERENCES_ID = 'search-preferences'
type SearchPreferencesData = { scopeId: string; disabledPluginIds: string[] }

const resultsGridClassName =
  'grid grid-cols-[repeat(auto-fill,minmax(7.5rem,1fr))] gap-1 sm:grid-cols-[repeat(auto-fill,minmax(9rem,1fr))] sm:gap-2'

export const SearchContentWindow: FC<SearchContentWindowProps> = ({ closeSelf, targetComicId }) => {
  const { t } = useTranslation()
  const queryClient = useQueryClient()

  const pluginsQuery = useDbListQuery<PluginRecordData>('plugins', 500, 0)
  const libraryQuery = useLibraryListQuery()
  const targetComicQuery = useLibraryComicQuery(targetComicId)
  const searchPreferencesQuery = useDbFindQuery<SearchPreferencesData>(
    'app_state',
    'scopeId',
    SEARCH_PREFERENCES_ID,
    1
  )
  const upsertSearchPreferences = useDbUpsertMutation<SearchPreferencesData>()

  const [query, setQuery] = useState('')
  // null until the saved filters load, so the first search already respects them.
  const [disabledPluginIds, setDisabledPluginIds] = useState<string[] | null>(null)
  const [results, setResults] = useState<SearchResultItem[]>([])
  const [searchedQuery, setSearchedQuery] = useState('')
  const [isSearching, setIsSearching] = useState(false)
  const [searchErrors, setSearchErrors] = useState<PluginSearchError[]>([])
  const [addingByResultId, setAddingByResultId] = useState<Record<string, boolean>>({})
  const [addProgressByResultId, setAddProgressByResultId] = useState<Record<string, AddToDatabaseProgress>>({})
  const [selectedResultId, setSelectedResultId] = useState<string | null>(null)
  const [detailsByResultId, setDetailsByResultId] = useState<Record<string, SearchResultDetails>>({})
  const [loadingDetailsByResultId, setLoadingDetailsByResultId] = useState<Record<string, boolean>>({})
  const searchDebounceRef = useRef<number | null>(null)
  const searchRequestRef = useRef(0)

  useEffect(() => {
    if (disabledPluginIds !== null) return
    if (searchPreferencesQuery.isSuccess) {
      const saved = searchPreferencesQuery.data[0]?.data.disabledPluginIds
      setDisabledPluginIds(Array.isArray(saved) ? saved.filter((id) => typeof id === 'string') : [])
    } else if (searchPreferencesQuery.isError) {
      setDisabledPluginIds([])
    }
  }, [disabledPluginIds, searchPreferencesQuery.isSuccess, searchPreferencesQuery.isError, searchPreferencesQuery.data])

  const plugins = useMemo(
    () => listInstalledPlugins(pluginsQuery.data ?? []).filter((plugin) => plugin.enabled),
    [pluginsQuery.data]
  )

  const selectedPlugins = useMemo(() => {
    if (disabledPluginIds === null) return []
    return plugins.filter((plugin) => !disabledPluginIds.includes(plugin.id))
  }, [plugins, disabledPluginIds])

  const saveDisabledPluginIds = (next: string[]) => {
    setDisabledPluginIds(next)
    const data: SearchPreferencesData = { scopeId: SEARCH_PREFERENCES_ID, disabledPluginIds: next }
    queryClient.setQueryData(restQueryKeys.dbFind('app_state', 'scopeId', SEARCH_PREFERENCES_ID, 1), [
      { id: SEARCH_PREFERENCES_ID, created_at: '', updated_at: '', data }
    ])
    upsertSearchPreferences.mutate({ table: 'app_state', id: SEARCH_PREFERENCES_ID, data })
  }

  const handleTogglePlugin = (pluginId: string) => {
    const current = disabledPluginIds ?? []
    saveDisabledPluginIds(
      current.includes(pluginId) ? current.filter((id) => id !== pluginId) : [...current, pluginId]
    )
  }

  const handleEnableAllPlugins = () => saveDisabledPluginIds([])

  const existingWorkSourceKeySet = useMemo(() => {
    const set = new Set<string>()
    for (const work of libraryQuery.data ?? []) {
      for (const sourceKey of work.sourceKeys ?? []) {
        if (sourceKey) set.add(sourceKey)
      }
    }
    return set
  }, [libraryQuery.data])

  const targetComicSourceKeySet = useMemo(() => {
    const set = new Set<string>()
    for (const source of targetComicQuery.data?.sources ?? []) {
      const tag = typeof source.pluginTag === 'string' ? source.pluginTag.trim() : ''
      const siteId = typeof source.sourceSiteId === 'string' ? source.sourceSiteId.trim() : ''
      if (tag && siteId) set.add(`${tag}:${siteId}`)
    }
    return set
  }, [targetComicQuery.data])

  const isAlreadyAdded = (item: SearchResultItem) => {
    const sourceKey = `${item.pluginTag}:${item.siteId}`
    return targetComicId ? targetComicSourceKeySet.has(sourceKey) : existingWorkSourceKeySet.has(sourceKey)
  }

  const resetResults = () => {
    setResults([])
    setSearchErrors([])
    setSearchedQuery('')
    setSelectedResultId(null)
    setDetailsByResultId({})
    setLoadingDetailsByResultId({})
  }

  const handleSearch = async (searchValue: string) => {
    const requestId = ++searchRequestRef.current
    if (!searchValue.trim() || selectedPlugins.length === 0) {
      resetResults()
      setIsSearching(false)
      return
    }

    setIsSearching(true)
    try {
      const { results: nextResults, errors } = await searchByPlugins(selectedPlugins, searchValue)
      // A slower, older search must not overwrite the results of the latest one.
      if (requestId !== searchRequestRef.current) return
      setResults(nextResults)
      setSearchErrors(errors)
      setSearchedQuery(searchValue)
      setSelectedResultId(null)
      setDetailsByResultId({})
      setLoadingDetailsByResultId({})
    } finally {
      if (requestId === searchRequestRef.current) setIsSearching(false)
    }
  }

  useEffect(() => {
    if (searchDebounceRef.current) {
      window.clearTimeout(searchDebounceRef.current)
    }

    searchDebounceRef.current = window.setTimeout(() => {
      void handleSearch(query)
    }, 600)

    return () => {
      if (searchDebounceRef.current) {
        window.clearTimeout(searchDebounceRef.current)
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- re-search when the query or the plugin set changes
  }, [query, selectedPlugins])

  const handleSelectResult = async (item: SearchResultItem) => {
    setSelectedResultId(item.id)

    if (detailsByResultId[item.id] || loadingDetailsByResultId[item.id]) {
      return
    }

    setLoadingDetailsByResultId((current) => ({ ...current, [item.id]: true }))
    try {
      const details = await loadSearchResultDetails(item)
      setDetailsByResultId((current) => ({ ...current, [item.id]: details }))
    } finally {
      setLoadingDetailsByResultId((current) => ({ ...current, [item.id]: false }))
    }
  }

  const closeDetails = useCallback(() => setSelectedResultId(null), [])

  const handleAddComic = async (item: SearchResultItem) => {
    setAddingByResultId((current) => ({ ...current, [item.id]: true }))
    setAddProgressByResultId((current) => ({
      ...current,
      [item.id]: {
        value: 0,
        message: t(targetComicId ? 'searchContent.actions.linking' : 'searchContent.actions.adding')
      }
    }))
    try {
      await addSearchResultToDatabase(item, selectedPlugins, {
        targetComicId,
        onProgress: (progress) => {
          setAddProgressByResultId((current) => ({
            ...current,
            [item.id]: {
              value: progress.value,
              message: progress.message ? t(progress.message) : undefined
            }
          }))
        }
      })
      await queryClient.invalidateQueries({ queryKey: restQueryKeys.library })
      await queryClient.invalidateQueries({ queryKey: ['rest', 'library', 'comic'] })
      await queryClient.invalidateQueries({ queryKey: ['rest', 'library', 'chapters'] })
      // Sends the comic to the account now instead of at the next periodic sync.
      void syncAccount().catch((error: unknown) => console.warn('[account-sync]', error))
    } finally {
      setAddingByResultId((current) => ({ ...current, [item.id]: false }))
      setAddProgressByResultId((current) => {
        const next = { ...current }
        delete next[item.id]
        return next
      })
    }
  }

  const addLabel = t(targetComicId ? 'searchContent.actions.linkToCurrent' : 'searchContent.actions.add')
  const addingLabel = t(targetComicId ? 'searchContent.actions.linking' : 'searchContent.actions.adding')
  const addedLabel = t(targetComicId ? 'searchContent.actions.linked' : 'searchContent.actions.added')
  const selectedResult = results.find((item) => item.id === selectedResultId) ?? null
  const hasQuery = query.trim().length > 0
  const noPluginsEnabled = disabledPluginIds !== null && plugins.length > 0 && selectedPlugins.length === 0

  const renderBody = () => {
    if (noPluginsEnabled) {
      return (
        <div className="flex flex-col items-center gap-3 py-16 text-center text-sm text-muted-foreground">
          <p>{t('searchContent.plugins.noneEnabled')}</p>
          <Button type="button" variant="outline" onClick={handleEnableAllPlugins}>
            {t('searchContent.plugins.enableAll')}
          </Button>
        </div>
      )
    }

    if (!hasQuery) {
      return (
        <div className="flex flex-col items-center gap-2 py-16 text-center text-sm text-muted-foreground">
          <Search className="size-8 opacity-40" />
          <p>{t('searchContent.search.idle', { count: selectedPlugins.length })}</p>
        </div>
      )
    }

    if (results.length === 0 && (isSearching || searchedQuery !== query)) {
      return (
        <div className={resultsGridClassName}>
          {Array.from({ length: 12 }, (_, index) => (
            <div key={index} className="flex flex-col gap-1.5 p-1.5">
              <Skeleton className="aspect-[2/3] w-full rounded-sm" />
              <Skeleton className="h-3.5 w-4/5" />
              <Skeleton className="h-3 w-1/2" />
            </div>
          ))}
        </div>
      )
    }

    if (results.length === 0) {
      return <p className="py-16 text-center text-sm text-muted-foreground">{t('searchContent.empty')}</p>
    }

    return (
      <>
        <p className="px-1.5 pb-1 text-xs text-muted-foreground">
          {t('searchContent.search.resultCount', { count: results.length })}
        </p>
        <div className={`${resultsGridClassName} transition-opacity ${isSearching ? 'opacity-50' : ''}`}>
          {results.map((item) => (
            <SearchResultCard
              key={item.id}
              item={item}
              isSelected={selectedResultId === item.id}
              alreadyAdded={isAlreadyAdded(item)}
              addedLabel={addedLabel}
              addProgress={addingByResultId[item.id] ? addProgressByResultId[item.id]?.value ?? 0 : undefined}
              onSelect={(current) => void handleSelectResult(current)}
            />
          ))}
        </div>
      </>
    )
  }

  return (
    // absolute: the window manager wraps content in an auto-height div, so h-full would not reach
    // the window height; the window frame is the positioned ancestor.
    <div className="absolute inset-0 flex flex-col overflow-hidden bg-background pt-[var(--cu-safe-top,0px)]">
      <header className="z-20 flex shrink-0 flex-col gap-3 border-b bg-background/80 px-3 pb-3 pt-3 supports-backdrop-filter:backdrop-blur-xl sm:px-6 sm:pt-4">
        <div className="flex items-center gap-2">
          <div className="flex h-11 min-w-0 flex-1 items-center gap-2 rounded-full border bg-muted/30 pl-4 pr-1.5 focus-within:border-primary/60 sm:h-12">
            {isSearching ? (
              <Loader2 className="size-5 shrink-0 animate-spin text-muted-foreground" />
            ) : (
              <Search className="size-5 shrink-0 text-muted-foreground" />
            )}
            <Input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={t('searchContent.search.placeholder')}
              className="h-full min-w-0 flex-1 rounded-none border-0 bg-transparent px-0 text-base shadow-none focus-visible:ring-0 dark:bg-transparent sm:text-lg"
              autoFocus
            />
            {hasQuery && (
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                className="shrink-0 rounded-full pointer-coarse:size-9"
                onClick={() => setQuery('')}
                aria-label={t('searchContent.search.clear')}
              >
                <X className="size-4" />
              </Button>
            )}
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="shrink-0 rounded-full pointer-coarse:size-11"
            onClick={() => closeSelf?.()}
            aria-label={t('searchContent.actions.close')}
          >
            <X className="size-5" />
          </Button>
        </div>

        {plugins.length > 0 && disabledPluginIds !== null && (
          <SearchPluginFilters
            plugins={plugins}
            disabledPluginIds={disabledPluginIds}
            onTogglePlugin={handleTogglePlugin}
            onEnableAll={handleEnableAllPlugins}
          />
        )}

        {targetComicId && targetComicQuery.data?.title && (
          <p className="text-xs text-muted-foreground">
            {t('searchContent.plugins.linkingSubtitle', { title: targetComicQuery.data.title })}
          </p>
        )}
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-1.5 pb-[calc(1rem+var(--cu-safe-bottom,0px))] pt-2 sm:px-4.5">
        <div className="w-full">
          {searchErrors.length > 0 && (
            <div className="mb-2 flex flex-col gap-1 rounded-md bg-destructive/10 px-3 py-2 text-xs text-destructive">
              {searchErrors.map((error) => (
                <p key={`${error.pluginId}:${error.endpoint}`} className="flex items-start gap-1.5">
                  <AlertTriangle className="mt-px size-3.5 shrink-0" />
                  <span className="min-w-0 [overflow-wrap:anywhere]">
                    <strong className="font-medium">{error.pluginName}</strong>: {error.message}
                  </span>
                </p>
              ))}
            </div>
          )}
          {renderBody()}
        </div>
      </div>

      {selectedResult && (
        <SearchResultDetailsPanel
          item={selectedResult}
          details={detailsByResultId[selectedResult.id]}
          isLoadingDetails={Boolean(loadingDetailsByResultId[selectedResult.id])}
          alreadyAdded={isAlreadyAdded(selectedResult)}
          isAdding={Boolean(addingByResultId[selectedResult.id])}
          addProgress={addProgressByResultId[selectedResult.id]?.value}
          addProgressMessage={addProgressByResultId[selectedResult.id]?.message}
          addLabel={addLabel}
          addingLabel={addingLabel}
          addedLabel={addedLabel}
          onAdd={(item) => void handleAddComic(item)}
          onClose={closeDetails}
        />
      )}
    </div>
  )
}
