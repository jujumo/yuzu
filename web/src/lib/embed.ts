// Images embarquées dans la note, en base64, écrites en style référence :
//   ![nom][img-1]   à l'endroit de l'image
//   [img-1]: data:image/webp;base64,...   en bas de la note

/** Le serveur refuse au-delà de 10 Mo ; on garde de la marge pour le chiffrement. */
export const MAX_NOTE_BYTES = 8 * 1024 * 1024

export const DATA_URL = /data:image\/[\w.+-]+;base64,[A-Za-z0-9+/=]*/g
const DEFINITION = /^\[(img-\d+)\]:[ \t]*data:image\/\S*[ \t]*(?:\r?\n|$)/gm

export function nextImageLabel(text: string): string {
  let max = 0
  for (const match of text.matchAll(/\[img-(\d+)\]/g)) max = Math.max(max, Number(match[1]))
  return `img-${max + 1}`
}

/** Texte alternatif sûr à partir d'un nom de fichier. */
export function altText(name: string): string {
  return name.replace(/\.[^.]*$/, '').replace(/[\[\]\\\r\n]/g, ' ').trim() || 'image'
}

/** Poids approximatif de l'image décodée. */
export function dataUrlBytes(dataUrl: string): number {
  return Math.round((dataUrl.length - dataUrl.indexOf(',') - 1) * 0.75)
}

export function formatSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} ko`
  return `${(bytes / 1024 / 1024).toFixed(1).replace('.', ',')} Mo`
}

/** Retire les définitions d'images qui ne sont plus utilisées dans la note. */
export function pruneImageDefinitions(text: string): string {
  const withoutDefinitions = text.replace(DEFINITION, '')
  const pruned = text.replace(DEFINITION, (line, label: string) => (withoutDefinitions.includes(`[${label}]`) ? line : ''))
  return pruned === text ? text : pruned.replace(/\n{2,}$/, '\n')
}

/** Remplace le base64 par un résumé, pour afficher une note en texte brut. */
export function maskDataUrls(text: string): string {
  return text.replace(DATA_URL, (url) => `(image, ${formatSize(dataUrlBytes(url))})`)
}
