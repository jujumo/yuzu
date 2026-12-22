import { EditorSelection, EditorState } from '@codemirror/state'
import { describe, expect, it } from 'vitest'
import * as commands from './commands'

/** Applique une commande à un texte où `[` et `]` délimitent la sélection (`|` = curseur). */
function run(command: commands.Command, marked: string): string {
  const cursor = marked.indexOf('|')
  const from = cursor >= 0 ? cursor : marked.indexOf('<')
  const to = cursor >= 0 ? cursor : marked.indexOf('>') - 1
  const doc = marked.replace(/[|<>]/g, '')
  const state = EditorState.create({ doc, selection: EditorSelection.range(from, to) })
  const next = state.update(command(state)).state
  const { from: a, to: b } = next.selection.main
  const text = next.doc.toString()
  return a === b ? `${text.slice(0, a)}|${text.slice(a)}` : `${text.slice(0, a)}<${text.slice(a, b)}>${text.slice(b)}`
}

describe('gras, italique, code', () => {
  it('entoure la sélection', () => {
    expect(run(commands.bold, 'un <mot> ici')).toBe('un **<mot>** ici')
    expect(run(commands.italic, 'un <mot> ici')).toBe('un *<mot>* ici')
    expect(run(commands.code, 'un <mot> ici')).toBe('un `<mot>` ici')
  })
  it('insère un texte à remplacer quand rien n\'est sélectionné', () => {
    expect(run(commands.bold, 'a |')).toBe('a **<gras>**')
  })
  it('retire les marqueurs autour de la sélection', () => {
    expect(run(commands.bold, 'un **<mot>** ici')).toBe('un <mot> ici')
    expect(run(commands.italic, 'un *<mot>* ici')).toBe('un <mot> ici')
  })
  it('retire les marqueurs compris dans la sélection', () => {
    expect(run(commands.bold, 'un <**mot**> ici')).toBe('un <mot> ici')
  })
  it('distingue le gras de l\'italique', () => {
    expect(run(commands.italic, '**<mot>**')).toBe('***<mot>***')
    expect(run(commands.italic, '***<mot>***')).toBe('**<mot>**')
    expect(run(commands.bold, '***<mot>***')).toBe('*<mot>*')
  })
  it('fait un bloc de code sur plusieurs lignes', () => {
    expect(run(commands.code, 'a\n<b\nc>\nd')).toBe('a\n```\n<b\nc>\n```\nd')
  })
})

describe('liens', () => {
  it('garde la sélection comme texte et attend l\'adresse', () => {
    expect(run(commands.link, 'voir <ici>')).toBe('voir [ici](<https://>)')
  })
  it('garde une adresse sélectionnée et attend le texte', () => {
    expect(run(commands.link, '<https://example.org>')).toBe('[<texte>](https://example.org)')
  })
  it('insère un lien vers une note, en échappant le titre', () => {
    expect(run(commands.noteLink('Courses [bio]', 'abc'), 'a |')).toBe('a [Courses \\[bio\\]](:/abc)|')
  })
})

describe('listes', () => {
  it('préfixe chaque ligne non vide', () => {
    expect(run(commands.bulletList, '<un\n\ndeux>')).toBe('<- un\n\n- deux>')
    expect(run(commands.numberedList, '<un\ndeux>')).toBe('<1. un\n2. deux>')
    expect(run(commands.checkList, 'u|n')).toBe('- [ ] u|n')
  })
  it('retire le préfixe si toutes les lignes l\'ont déjà', () => {
    expect(run(commands.bulletList, '<- un\n- deux>')).toBe('<un\ndeux>')
    expect(run(commands.checkList, '- [x] u|n')).toBe('u|n')
  })
  it('convertit un type de liste en un autre, en gardant le retrait', () => {
    expect(run(commands.numberedList, '<  - un\n  - deux>')).toBe('<  1. un\n  2. deux>')
    expect(run(commands.bulletList, '- [ ] u|n')).toBe('- u|n')
  })
  it('commence une liste sur une ligne vide', () => {
    expect(run(commands.bulletList, 'a\n|')).toBe('a\n- |')
  })
})

describe('titres', () => {
  it('fait tourner le niveau', () => {
    expect(run(commands.heading, 'ti|tre')).toBe('# ti|tre')
    expect(run(commands.heading, '# ti|tre')).toBe('## ti|tre')
    expect(run(commands.heading, '### ti|tre')).toBe('ti|tre')
  })
})

describe('blocs', () => {
  it('isole la ligne horizontale par des lignes vides', () => {
    expect(run(commands.horizontalRule, 'avant|\naprès')).toBe('avant\n\n---\n|\naprès')
    expect(run(commands.horizontalRule, '|')).toBe('---\n|')
  })
  it('insère un tableau et sélectionne la première cellule', () => {
    expect(run(commands.table, 'a\n\n|')).toBe('a\n\n| <Colonne 1> | Colonne 2 |\n| --- | --- |\n|  |  |\n')
  })
  it('insère la date et l\'heure', () => {
    expect(run(commands.dateTime(new Date(2026, 11, 22, 8, 5)), 'le |')).toBe('le 22/12/2026 08:05|')
  })
})

describe('images', () => {
  const png = 'data:image/png;base64,AAAA'
  it('met la référence au curseur et la définition en fin de note', () => {
    expect(run(commands.image('photo.png', png), 'a |b\n')).toBe('a ![photo][img-1]|b\n\n[img-1]: data:image/png;base64,AAAA\n')
  })
  it('numérote à la suite et regroupe les définitions', () => {
    expect(run(commands.image('x.jpg', png), '|![a][img-1]\n\n[img-1]: data:image/png;base64,BB\n')).toBe(
      '![x][img-2]|![a][img-1]\n\n[img-1]: data:image/png;base64,BB\n[img-2]: data:image/png;base64,AAAA\n',
    )
  })
  it('fonctionne dans une note vide', () => {
    expect(run(commands.image('x.jpg', png), '|')).toBe('![x][img-1]|\n\n[img-1]: data:image/png;base64,AAAA\n')
  })
})
