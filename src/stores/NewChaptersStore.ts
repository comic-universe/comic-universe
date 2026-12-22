import { create } from 'zustand'
import { loadNewChapters, saveNewChapters, type NewChaptersState } from 'services/newChapters/state'

interface NewChaptersStore {
  /** By comic id: chapters that arrived since the user last opened the comic. */
  comics: NewChaptersState['comics']
  checkedAt: string | null
  hydrated: boolean
  checking: boolean
  hydrate: () => Promise<void>
  /** Adds chapters found for a comic to its badge. */
  add: (comicId: string, count: number) => Promise<void>
  /** The user opened the comic: its badge goes. */
  clear: (comicId: string) => Promise<void>
  setChecking: (checking: boolean) => void
  setCheckedAt: (checkedAt: string) => Promise<void>
}

/** New chapters found by the automatic check, kept on this device (app_state `new_chapters`). */
export const useNewChaptersStore = create<NewChaptersStore>((set, get) => {
  const persist = () => saveNewChapters({ comics: get().comics, checkedAt: get().checkedAt })

  return {
    comics: {},
    checkedAt: null,
    hydrated: false,
    checking: false,
    hydrate: async () => {
      if (get().hydrated) return
      const state = await loadNewChapters()
      set({ comics: state.comics, checkedAt: state.checkedAt, hydrated: true })
    },
    add: async (comicId, count) => {
      const previous = get().comics[comicId]
      set({
        comics: {
          ...get().comics,
          [comicId]: {
            count: (previous?.count ?? 0) + count,
            since: previous?.since ?? new Date().toISOString()
          }
        }
      })
      await persist()
    },
    clear: async (comicId) => {
      if (!get().comics[comicId]) return
      const { [comicId]: _removed, ...rest } = get().comics
      set({ comics: rest })
      await persist()
    },
    setChecking: (checking) => set({ checking }),
    setCheckedAt: async (checkedAt) => {
      set({ checkedAt })
      await persist()
    }
  }
})
