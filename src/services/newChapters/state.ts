import { dbGet, dbUpsert } from 'services'

const STATE_ID = 'new_chapters'

/** Comics with chapters the user hasn't looked at yet, and when the library was last checked. */
export interface NewChaptersState extends Record<string, unknown> {
  /** By comic id: how many chapters arrived since the user last opened the comic. */
  comics: Record<string, { count: number; since: string }>
  /** When the last full check finished (ISO), or null before the first one. */
  checkedAt: string | null
}

export async function loadNewChapters(): Promise<NewChaptersState> {
  const record = await dbGet<NewChaptersState>('app_state', STATE_ID)
  return { comics: record?.data?.comics ?? {}, checkedAt: record?.data?.checkedAt ?? null }
}

export async function saveNewChapters(state: NewChaptersState): Promise<void> {
  await dbUpsert('app_state', state, STATE_ID)
}
