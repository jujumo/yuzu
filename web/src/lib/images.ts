// Prépare une image à embarquer dans une note : réduction, réencodage, base64.
// Dépend du navigateur (canvas), donc pas de test unitaire ici.

const MAX_SIDE = 1600
const QUALITY = 0.85
/** Les seuls formats que le rendu accepte en `data:`. */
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

/** Réduit l'image à 1600 px de côté au plus et renvoie son URL `data:`. */
export async function imageToDataUrl(file: Blob): Promise<string> {
  if (file.type === 'image/gif') return toDataUrl(file) // on garde l'animation

  let bitmap: ImageBitmap
  try {
    bitmap = await createImageBitmap(file)
  } catch {
    throw new Error('Ce fichier n\'est pas une image lisible.')
  }
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(bitmap.width * scale))
  canvas.height = Math.max(1, Math.round(bitmap.height * scale))
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  bitmap.close()

  // WebP si le navigateur sait l'écrire ; sinon il renvoie du PNG, trop lourd pour une photo
  let encoded = await encode(canvas, 'image/webp')
  if (encoded?.type !== 'image/webp' && file.type === 'image/jpeg') encoded = await encode(canvas, 'image/jpeg')
  if (!encoded || !EMBEDDABLE.includes(encoded.type)) throw new Error('Le navigateur n\'a pas pu convertir cette image.')

  // l'original, s'il n'a pas été réduit et qu'il est plus léger (petites captures PNG, JPEG déjà compressés)
  const keepOriginal = scale === 1 && EMBEDDABLE.includes(file.type) && file.size <= encoded.size
  return toDataUrl(keepOriginal ? file : encoded)
}
