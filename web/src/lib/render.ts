// Rendu d'une note en HTML : markdown-it, puis DOMPurify côté navigateur.

import DOMPurify from 'dompurify'
import MarkdownIt from 'markdown-it'
import { bodyOf } from './notes'

/** Préfixe des liens vers une autre note : `[Titre](:/id)`, comme Joplin. */
export const NOTE_LINK = ':/'

const md = new MarkdownIt({ linkify: true, breaks: true })

// Les liens externes s'ouvrent dans un nouvel onglet.
const defaultLinkOpen = md.renderer.rules.link_open
md.renderer.rules.link_open = (tokens, idx, options, env, self) => {
  const token = tokens[idx]
  if (!String(token.attrGet('href') ?? '').startsWith(NOTE_LINK)) {
    token.attrSet('target', '_blank')
    token.attrSet('rel', 'noopener noreferrer')
  }
  return defaultLinkOpen ? defaultLinkOpen(tokens, idx, options, env, self) : self.renderToken(tokens, idx, options)
}

// Cases à cocher : `- [ ] à faire` et `- [x] fait`.
md.core.ruler.after('inline', 'task-lists', (state) => {
  const tokens = state.tokens
  for (let i = 2; i < tokens.length; i++) {
    const inline = tokens[i]
    if (inline.type !== 'inline' || tokens[i - 1].type !== 'paragraph_open' || tokens[i - 2].type !== 'list_item_open') continue
    const first = inline.children?.[0]
    const match = first?.type === 'text' ? /^\[([ xX])\] /.exec(first.content) : null
    if (!first || !match) continue
    first.content = first.content.slice(match[0].length)
    const box = new state.Token('html_inline', '', 0)
    box.content = `<input type="checkbox" disabled${match[1] === ' ' ? '' : ' checked'}> `
    inline.children!.unshift(box)
    tokens[i - 2].attrJoin('class', 'task')
  }
})

/** HTML non assaini : à ne jamais injecter tel quel dans la page. */
export function renderMarkdown(text: string): string {
  return md.render(bodyOf(text))
}

export function renderNote(text: string): string {
  return DOMPurify.sanitize(renderMarkdown(text), { ADD_ATTR: ['target'] })
}
