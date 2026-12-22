import { EditorSelection, EditorState } from '@codemirror/state'
import { describe, expect, it } from 'vitest'
import * as commands from './commands'

/** Applies a command to a text where `<` and `>` delimit the selection (`|` = cursor). */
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

describe('bold, italic, code', () => {
  it('wraps the selection', () => {
    expect(run(commands.bold, 'one <word> here')).toBe('one **<word>** here')
    expect(run(commands.italic, 'one <word> here')).toBe('one *<word>* here')
    expect(run(commands.code, 'one <word> here')).toBe('one `<word>` here')
  })
  it('inserts a placeholder when nothing is selected', () => {
    expect(run(commands.bold, 'a |')).toBe('a **<bold>**')
  })
  it('removes the markers around the selection', () => {
    expect(run(commands.bold, 'one **<word>** here')).toBe('one <word> here')
    expect(run(commands.italic, 'one *<word>* here')).toBe('one <word> here')
  })
  it('removes the markers inside the selection', () => {
    expect(run(commands.bold, 'one <**word**> here')).toBe('one <word> here')
  })
  it('tells bold from italic', () => {
    expect(run(commands.italic, '**<word>**')).toBe('***<word>***')
    expect(run(commands.italic, '***<word>***')).toBe('**<word>**')
    expect(run(commands.bold, '***<word>***')).toBe('*<word>*')
  })
  it('makes a code block over several lines', () => {
    expect(run(commands.code, 'a\n<b\nc>\nd')).toBe('a\n```\n<b\nc>\n```\nd')
  })
})

describe('links', () => {
  it('keeps the selection as text and waits for the address', () => {
    expect(run(commands.link, 'see <here>')).toBe('see [here](<https://>)')
  })
  it('keeps a selected address and waits for the text', () => {
    expect(run(commands.link, '<https://example.org>')).toBe('[<text>](https://example.org)')
  })
  it('inserts a link to a note, escaping the title', () => {
    expect(run(commands.noteLink('Groceries [organic]', 'abc'), 'a |')).toBe('a [Groceries \\[organic\\]](:/abc)|')
  })
})

describe('lists', () => {
  it('prefixes every non-empty line', () => {
    expect(run(commands.bulletList, '<one\n\ntwo>')).toBe('<- one\n\n- two>')
    expect(run(commands.numberedList, '<one\ntwo>')).toBe('<1. one\n2. two>')
    expect(run(commands.checkList, 'o|ne')).toBe('- [ ] o|ne')
  })
  it('removes the prefix if every line already has it', () => {
    expect(run(commands.bulletList, '<- one\n- two>')).toBe('<one\ntwo>')
    expect(run(commands.checkList, '- [x] o|ne')).toBe('o|ne')
  })
  it('converts one kind of list to another, keeping the indentation', () => {
    expect(run(commands.numberedList, '<  - one\n  - two>')).toBe('<  1. one\n  2. two>')
    expect(run(commands.bulletList, '- [ ] o|ne')).toBe('- o|ne')
  })
  it('starts a list on an empty line', () => {
    expect(run(commands.bulletList, 'a\n|')).toBe('a\n- |')
  })
})

describe('headings', () => {
  it('cycles through the levels', () => {
    expect(run(commands.heading, 'ti|tle')).toBe('# ti|tle')
    expect(run(commands.heading, '# ti|tle')).toBe('## ti|tle')
    expect(run(commands.heading, '### ti|tle')).toBe('ti|tle')
  })
})

describe('blocks', () => {
  it('sets the horizontal rule apart with empty lines', () => {
    expect(run(commands.horizontalRule, 'before|\nafter')).toBe('before\n\n---\n|\nafter')
    expect(run(commands.horizontalRule, '|')).toBe('---\n|')
  })
  it('inserts a table and selects the first cell', () => {
    expect(run(commands.table, 'a\n\n|')).toBe('a\n\n| <Column 1> | Column 2 |\n| --- | --- |\n|  |  |\n')
  })
  it('inserts the date and time', () => {
    expect(run(commands.dateTime(new Date(2026, 11, 22, 8, 5)), 'on |')).toBe('on 22/12/2026 08:05|')
  })
})

describe('images', () => {
  const png = 'data:image/png;base64,AAAA'
  it('puts the reference at the cursor and the definition at the end of the note', () => {
    expect(run(commands.image('photo.png', png), 'a |b\n')).toBe('a ![photo][img-1]|b\n\n[img-1]: data:image/png;base64,AAAA\n')
  })
  it('numbers in sequence and groups the definitions', () => {
    expect(run(commands.image('x.jpg', png), '|![a][img-1]\n\n[img-1]: data:image/png;base64,BB\n')).toBe(
      '![x][img-2]|![a][img-1]\n\n[img-1]: data:image/png;base64,BB\n[img-2]: data:image/png;base64,AAAA\n',
    )
  })
  it('works in an empty note', () => {
    expect(run(commands.image('x.jpg', png), '|')).toBe('![x][img-1]|\n\n[img-1]: data:image/png;base64,AAAA\n')
  })
})
