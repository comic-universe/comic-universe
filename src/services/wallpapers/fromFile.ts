import type { StoredWallpaper } from './storage'

/** Longest side kept: enough for a 1440p window, and small enough to load at once. */
const IMAGE_SIDE = 2560
const PREVIEW_SIDE = 480

const readDataUrl = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(file)
  })

function drawAsJpeg(image: HTMLImageElement, longestSide: number, quality: number): string {
  const scale = Math.min(1, longestSide / Math.max(image.naturalWidth, image.naturalHeight))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(image.naturalWidth * scale))
  canvas.height = Math.max(1, Math.round(image.naturalHeight * scale))
  const context = canvas.getContext('2d')
  if (!context) throw new Error('No canvas')
  // JPEG has no transparency: the app's dark color shows through instead of black.
  context.fillStyle = '#090b14'
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.drawImage(image, 0, 0, canvas.width, canvas.height)
  return canvas.toDataURL('image/jpeg', quality)
}

/**
 * Makes a background from a picture the user chose. It is drawn again, so only pixels are kept
 * (no location or camera details), at a size that suits a window. Fails if it isn't an image.
 */
export async function wallpaperFromFile(file: File): Promise<StoredWallpaper> {
  const image = new Image()
  image.src = await readDataUrl(file)
  await image.decode()
  if (!image.naturalWidth || !image.naturalHeight) throw new Error('Not an image')
  return {
    id: crypto.randomUUID(),
    name: file.name.replace(/\.[^.]+$/, '').slice(0, 80),
    image: drawAsJpeg(image, IMAGE_SIDE, 0.88),
    preview: drawAsJpeg(image, PREVIEW_SIDE, 0.8),
    addedAt: Date.now()
  }
}
