// Outils de la barre d'édition. Chaque commande lit l'état de l'éditeur et renvoie
// la transaction à appliquer : pas de DOM, donc testable sans navigateur.

import { EditorSelection, type ChangeSet, type EditorState, type Line, type TransactionSpec } from '@codemirror/state'
import { altText, nextImageLabel } from './embed'
import { NOTE_LINK } from './render'

export type Command = (state: EditorState) => TransactionSpec
type Inline = 'bold' | 'italic' | 'code'
type ListKind = 'bullet' | 'number' | 'check'

const INLINE: Record<Inline, { marker: string; placeholder: string; wrapped: (run: number) => boolean }> = {
  bold: { marker: '**', placeholder: 'gras', wrapped: (run) => run >= 2 },
  italic: { marker: '*', placeholder: 'italique', wrapped: (run) => run % 2 === 1 },
  code: { marker: '`', placeholder: 'code', wrapped: (run) => run >= 1 },
}

/** Nombre de `char` consécutifs (3 au plus) en partant de `pos` dans la direction `step`. */
function run(text: string, pos: number, step: 1 | -1, char: string): number {
  let count = 0
  for (let i = step === 1 ? pos : pos - 1; count < 3 && text[i] === char; i += step) count++
  return count
}

function toggleInline(kind: Inline): Command {
  const { marker, placeholder, wrapped } = INLINE[kind]
  const char = marker[0]
  const size = marker.length
  return (state) => {
    const doc = state.doc.toString()
    return state.changeByRange((range) => {
      const { from, to } = range
      if (range.empty) {
        return {
          changes: { from, insert: marker + placeholder + marker },
          range: EditorSelection.range(from + size, from + size + placeholder.length),
        }
      }
      // marqueurs juste autour de la sélection : les retirer
      if (wrapped(Math.min(run(doc, from, -1, char), run(doc, to, 1, char)))) {
        return {
          changes: [{ from: from - size, to: from }, { from: to, to: to + size }],
          range: EditorSelection.range(from - size, to - size),
        }
      }
      // marqueurs dans la sélection : les retirer aussi
      if (to - from > 2 * size && wrapped(Math.min(run(doc, from, 1, char), run(doc, to, -1, char)))) {
        return {
          changes: [{ from, to: from + size }, { from: to - size, to }],
          range: EditorSelection.range(from, to - 2 * size),
        }
      }
      return {
        changes: [{ from, insert: marker }, { from: to, insert: marker }],
        range: EditorSelection.range(from + size, to + size),
      }
    })
  }
}

export const bold = toggleInline('bold')
export const italic = toggleInline('italic')
const inlineCode = toggleInline('code')

/** Code en ligne, ou bloc de code si la sélection couvre plusieurs lignes. */
export const code: Command = (state) => {
  const { from, to } = state.selection.main
  const first = state.doc.lineAt(from)
  const last = state.doc.lineAt(to)
  if (first.number === last.number) return inlineCode(state)
  return {
    changes: [{ from: first.from, insert: '```\n' }, { from: last.to, insert: '\n```' }],
    selection: EditorSelection.range(first.from + 4, last.to + 4),
  }
}

export const link: Command = (state) =>
  state.changeByRange((range) => {
    const text = state.sliceDoc(range.from, range.to)
    const isUrl = /^(https?:\/\/|mailto:)\S+$/.test(text)
    const label = isUrl || !text ? 'texte' : text
    const url = isUrl ? text : 'https://'
    const start = range.from + 1
    return {
      changes: { from: range.from, to: range.to, insert: `[${label}](${url})` },
      // on sélectionne ce qui reste à saisir : le texte si on avait l'adresse, sinon l'adresse
      range: isUrl || !text
        ? EditorSelection.range(start, start + label.length)
        : EditorSelection.range(start + label.length + 2, start + label.length + 2 + url.length),
    }
  })

/** Lignes touchées par la sélection principale. */
function selectedLines(state: EditorState): Line[] {
  const { from, to } = state.selection.main
  const lines: Line[] = []
  for (let n = state.doc.lineAt(from).number; n <= state.doc.lineAt(to).number; n++) lines.push(state.doc.line(n))
  return lines
}

/** Garde la sélection autour du texte d'origine quand on change des débuts de ligne. */
function mapSelection(set: ChangeSet, anchor: number, head: number) {
  if (anchor === head) return EditorSelection.cursor(set.mapPos(head, 1))
  return EditorSelection.range(set.mapPos(anchor, anchor < head ? -1 : 1), set.mapPos(head, anchor < head ? 1 : -1))
}

const LIST_PREFIX = /^(\s*)(?:[-*+] \[[ xX]\] |[-*+] |\d+[.)] )?/
const IS_KIND: Record<ListKind, RegExp> = {
  bullet: /^\s*[-*+] (?!\[[ xX]\] )/,
  number: /^\s*\d+[.)] /,
  check: /^\s*[-*+] \[[ xX]\] /,
}

function toggleList(kind: ListKind): Command {
  return (state) => {
    const all = selectedLines(state)
    // sur plusieurs lignes, les lignes vides sont laissées telles quelles
    const lines = all.length > 1 ? all.filter((line) => line.text.trim()) : all
    const remove = lines.every((line) => IS_KIND[kind].test(line.text))
    let index = 0
    const changes = lines.map((line) => {
      const [existing, indent] = LIST_PREFIX.exec(line.text)!
      index++
      const prefix = remove ? '' : kind === 'bullet' ? '- ' : kind === 'check' ? '- [ ] ' : `${index}. `
      return { from: line.from, to: line.from + existing.length, insert: indent + prefix }
    })
    const set = state.changes(changes)
    const { anchor, head } = state.selection.main
    return { changes: set, selection: mapSelection(set, anchor, head) }
  }
}

export const bulletList = toggleList('bullet')
export const numberedList = toggleList('number')
export const checkList = toggleList('check')

/** Fait tourner le niveau de titre de la ligne : aucun, #, ##, ###, aucun. */
export const heading: Command = (state) => {
  const changes = selectedLines(state)
    .filter((line, _, lines) => lines.length === 1 || line.text.trim())
    .map((line) => {
      const existing = /^(#{1,6})\s+|^/.exec(line.text)!
      const level = existing[1]?.length ?? 0
      const next = level >= 3 ? 0 : level + 1
      return { from: line.from, to: line.from + existing[0].length, insert: next ? `${'#'.repeat(next)} ` : '' }
    })
  const set = state.changes(changes)
  const { anchor, head } = state.selection.main
  return { changes: set, selection: mapSelection(set, anchor, head) }
}

/** Insère un bloc à la place de la sélection, séparé du reste par des lignes vides. */
function insertBlock(state: EditorState, block: string, select?: [number, number]): TransactionSpec {
  const { from, to } = state.selection.main
  const before = state.sliceDoc(Math.max(0, from - 2), from)
  const after = state.sliceDoc(to, to + 2)
  const lead = from === 0 || before.endsWith('\n\n') ? '' : before.endsWith('\n') ? '\n' : '\n\n'
  const trail = after.startsWith('\n\n') ? '' : after.startsWith('\n') || !after ? '\n' : '\n\n'
  const start = from + lead.length
  return {
    changes: { from, to, insert: lead + block + trail },
    selection: select
      ? EditorSelection.range(start + select[0], start + select[1])
      : EditorSelection.cursor(start + block.length + trail.length),
    scrollIntoView: true,
  }
}

export const horizontalRule: Command = (state) => insertBlock(state, '---')

export const table: Command = (state) =>
  insertBlock(state, '| Colonne 1 | Colonne 2 |\n| --- | --- |\n|  |  |', [2, 11])

export function formatDateTime(date: Date): string {
  const two = (n: number) => String(n).padStart(2, '0')
  return `${two(date.getDate())}/${two(date.getMonth() + 1)}/${date.getFullYear()} ${two(date.getHours())}:${two(date.getMinutes())}`
}

function insertText(state: EditorState, text: string): TransactionSpec {
  return state.changeByRange((range) => ({
    changes: { from: range.from, to: range.to, insert: text },
    range: EditorSelection.cursor(range.from + text.length),
  }))
}

export const dateTime = (date = new Date()): Command => (state) => insertText(state, formatDateTime(date))

export const noteLink = (title: string, id: string): Command => (state) =>
  insertText(state, `[${title.replace(/[\[\]\\]/g, '\\$&')}](${NOTE_LINK}${id})`)

/** Insère l'image à `at` (par défaut, à la place de la sélection) et sa définition en fin de note. */
export const image = (name: string, dataUrl: string, at?: number): Command => (state) => {
  const from = at ?? state.selection.main.from
  const to = at ?? state.selection.main.to
  const label = nextImageLabel(state.doc.toString())
  const reference = `![${altText(name)}][${label}]`
  const end = state.doc.length
  // les définitions se suivent en fin de note, séparées du texte par une ligne vide
  const target = state.doc.lineAt(to).number // la ligne qui reçoit la référence ne sera plus vide
  let last = state.doc.lines
  while (last > target && !state.doc.line(last).text.trim()) last--
  const wanted = last > target && /^\[img-\d+\]:/.test(state.doc.line(last).text) ? 1 : 2
  const separator = '\n'.repeat(Math.max(0, wanted - (state.doc.lines - last)))
  return {
    changes: [
      { from, to, insert: reference },
      { from: end, insert: `${separator}[${label}]: ${dataUrl}\n` },
    ],
    selection: EditorSelection.cursor(from + reference.length),
    scrollIntoView: true,
  }
}
