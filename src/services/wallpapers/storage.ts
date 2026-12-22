/** The user's own backgrounds, on this device only: IndexedDB, with small pictures for the list. */
const DATABASE = 'comic-universe-wallpapers'
const PREVIEWS = 'previews'
const IMAGES = 'images'

export interface WallpaperPreview {
  id: string
  name: string
  /** A small copy, as a data URL. */
  preview: string
  addedAt: number
}

export interface StoredWallpaper extends WallpaperPreview {
  /** The background itself, as a data URL. */
  image: string
}

const asPromise = <T>(request: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })

const open = () => {
  const request = indexedDB.open(DATABASE, 1)
  request.onupgradeneeded = () => {
    request.result.createObjectStore(PREVIEWS, { keyPath: 'id' })
    request.result.createObjectStore(IMAGES)
  }
  return asPromise(request)
}

/** Runs `work` in one transaction and waits until it is written. */
async function write(work: (transaction: IDBTransaction) => void): Promise<void> {
  const database = await open()
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction([PREVIEWS, IMAGES], 'readwrite')
      transaction.oncomplete = () => resolve()
      transaction.onerror = () => reject(transaction.error)
      transaction.onabort = () => reject(transaction.error)
      work(transaction)
    })
  } finally {
    database.close()
  }
}

async function read<T>(store: string, get: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const database = await open()
  try {
    return await asPromise(get(database.transaction(store).objectStore(store)))
  } finally {
    database.close()
  }
}

/** The user's backgrounds, oldest first, without the full images. */
export const listWallpapers = async (): Promise<WallpaperPreview[]> =>
  (await read<WallpaperPreview[]>(PREVIEWS, (store) => store.getAll())).sort(
    (a, b) => a.addedAt - b.addedAt
  )

/** A background's image, or null when it's gone. */
export const getWallpaperImage = async (id: string): Promise<string | null> =>
  (await read<string | undefined>(IMAGES, (store) => store.get(id))) ?? null

export const saveWallpaper = ({ image, ...preview }: StoredWallpaper) =>
  write((transaction) => {
    transaction.objectStore(PREVIEWS).put(preview)
    transaction.objectStore(IMAGES).put(image, preview.id)
  })

export const deleteWallpaper = (id: string) =>
  write((transaction) => {
    transaction.objectStore(PREVIEWS).delete(id)
    transaction.objectStore(IMAGES).delete(id)
  })
