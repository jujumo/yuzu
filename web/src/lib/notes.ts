// Une note est un fichier Markdown avec un en-tête YAML optionnel portant son titre.

const FRONT_MATTER = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/
const UNTITLED = 'Sans titre'

export function newId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
}

export function newNoteText(title = 'Nouvelle note'): string {
  return `---\ntitle: ${title}\n---\n\n`
}

function frontMatterTitle(text: string): string | null {
  const header = FRONT_MATTER.exec(text)?.[1]
  const line = header?.split(/\r?\n/).find((l) => /^title\s*:/.test(l))
  if (line === undefined) return null
  return line.replace(/^title\s*:\s*/, '').replace(/^(["'])(.*)\1$/, '$2').trim()
}

export function bodyOf(text: string): string {
  return text.replace(FRONT_MATTER, '')
}

export function titleOf(text: string): string {
  const title = frontMatterTitle(text)
  if (title) return title
  const heading = /^#\s+(.+)$/m.exec(bodyOf(text))?.[1]
  if (heading) return heading.trim()
  return bodyOf(text).split('\n').find((l) => l.trim())?.trim().slice(0, 60) || UNTITLED
}

/** Ajoute un suffixe au titre, en créant l'en-tête si besoin. */
export function withTitleSuffix(text: string, suffix: string): string {
  const title = `${titleOf(text)} ${suffix}`
  if (frontMatterTitle(text) !== null) {
    return text.replace(FRONT_MATTER, (block) => block.replace(/^title\s*:.*$/m, () => `title: ${title}`))
  }
  if (FRONT_MATTER.test(text)) return text.replace(/^---\r?\n/, () => `---\ntitle: ${title}\n`)
  return `---\ntitle: ${title}\n---\n\n${text}`
}
