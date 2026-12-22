// Prepares an image for embedding in a note: downscaling, re-encoding, base64.
// Depends on the browser (canvas), so no unit tests here.

const MAX_SIDE = 1600
const QUALITY = 0.85
/** The only formats the renderer accepts as `data:`. */
const EMBEDDABLE = ['image/png', 'image/jpeg', 'image/gif', 'image/webp']

function toDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result as string)
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(blob)
  })
}

function encode(canvas: HTMLCanvasElement, type: string): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, type, QUALITY))
}

/** Downscales the image to at most 1600 px per side and returns its `data:` URL. */
export async function imageToDataUrl(file: Blob): Promise<string> {
  if (file.type === 'image/gif') return toDataUrl(file) // keep the animation

  let bitmap: ImageBitmap
  try {
    bitmap = await createImageBitmap(file)
  } catch {
    throw new Error('This file is not a readable image.')
  }
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(bitmap.width * scale))
  canvas.height = Math.max(1, Math.round(bitmap.height * scale))
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  bitmap.close()

  // WebP if the browser can write it; otherwise it returns PNG, too heavy for a photo
  let encoded = await encode(canvas, 'image/webp')
  if (encoded?.type !== 'image/webp' && file.type === 'image/jpeg') encoded = await encode(canvas, 'image/jpeg')
  if (!encoded || !EMBEDDABLE.includes(encoded.type)) throw new Error('The browser could not convert this image.')

  // the original, if it was not downscaled and is lighter (small PNG screenshots, already compressed JPEGs)
  const keepOriginal = scale === 1 && EMBEDDABLE.includes(file.type) && file.size <= encoded.size
  return toDataUrl(keepOriginal ? file : encoded)
}
