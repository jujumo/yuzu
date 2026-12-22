// Images embedded in the note, in base64, written in reference style:
//   ![name][img-1]  where the image goes
//   [img-1]: data:image/webp;base64,...   at the bottom of the note

/** The server refuses anything above 10 MB; leave some room for encryption. */
export const MAX_NOTE_BYTES = 8 * 1024 * 1024

export const DATA_URL = /data:image\/[\w.+-]+;base64,[A-Za-z0-9+/=]*/g
const DEFINITION = /^\[(img-\d+)\]:[ \t]*data:image\/\S*[ \t]*(?:\r?\n|$)/gm

export function nextImageLabel(text: string): string {
  let max = 0
  for (const match of text.matchAll(/\[img-(\d+)\]/g)) max = Math.max(max, Number(match[1]))
  return `img-${max + 1}`
}

/** Safe alternative text from a file name. */
export function altText(name: string): string {
  return name.replace(/\.[^.]*$/, '').replace(/[\[\]\\\r\n]/g, ' ').trim() || 'image'
}

/** Approximate size of the decoded image. */
export function dataUrlBytes(dataUrl: string): number {
  return Math.round((dataUrl.length - dataUrl.indexOf(',') - 1) * 0.75)
}

export function formatSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

/** Removes the image definitions no longer used in the note. */
export function pruneImageDefinitions(text: string): string {
  const withoutDefinitions = text.replace(DEFINITION, '')
  const pruned = text.replace(DEFINITION, (line, label: string) => (withoutDefinitions.includes(`[${label}]`) ? line : ''))
  return pruned === text ? text : pruned.replace(/\n{2,}$/, '\n')
}

/** Replaces the base64 with a summary, to show a note as plain text. */
export function maskDataUrls(text: string): string {
  return text.replace(DATA_URL, (url) => `(image, ${formatSize(dataUrlBytes(url))})`)
}

const definitions = (text: string) =>
  new Map(Array.from(text.matchAll(/^\[(img-\d+)\]:[ \t]*(data:image\/\S*)/gm), (match) => [match[1], match[2]]))

/** Before merging two versions of a note: gives new labels to my images whose
 *  label names a different image in the other version, so that mixing parts of
 *  both never makes a reference point to the wrong image. */
export function relabelImages(mine: string, theirs: string): string {
  const other = definitions(theirs)
  let next = Number(nextImageLabel(mine + theirs).slice('img-'.length))
  for (const [label, url] of definitions(mine)) {
    if (!other.has(label) || other.get(label) === url) continue
    mine = mine.replaceAll(`[${label}]`, `[img-${next++}]`)
  }
  return mine
}
