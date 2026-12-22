// In the editor, folds the base64 of embedded images into an "image, 240 KB" chip.

import { StateField, type EditorState, type Range } from '@codemirror/state'
import { Decoration, EditorView, WidgetType, type DecorationSet } from '@codemirror/view'
import { DATA_URL, dataUrlBytes, formatSize } from './embed'

class Chip extends WidgetType {
  constructor(readonly label: string) {
    super()
  }
  eq(other: Chip) {
    return other.label === this.label
  }
  toDOM() {
    const chip = document.createElement('span')
    chip.className = 'cm-image-chip'
    chip.textContent = this.label
    return chip
  }
}

function chips(state: EditorState): DecorationSet {
  const ranges: Range<Decoration>[] = []
  for (const match of state.doc.toString().matchAll(DATA_URL)) {
    const widget = new Chip(`image, ${formatSize(dataUrlBytes(match[0]))}`)
    ranges.push(Decoration.replace({ widget }).range(match.index, match.index + match[0].length))
  }
  return Decoration.set(ranges)
}

export const imageChips = StateField.define<DecorationSet>({
  create: chips,
  update: (value, transaction) => (transaction.docChanged ? chips(transaction.state) : value),
  // atomic: the cursor skips the chip instead of entering the base64
  provide: (field) => [EditorView.decorations.from(field), EditorView.atomicRanges.of((view) => view.state.field(field))],
})
