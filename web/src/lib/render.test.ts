import { describe, expect, it } from 'vitest'
import { altText, maskDataUrls, nextImageLabel, pruneImageDefinitions } from './embed'
import { renderMarkdown } from './render'

describe('rendu Markdown', () => {
  it('ignore l\'en-tête YAML', () => {
    expect(renderMarkdown('---\ntitle: T\n---\n\n# Un')).toBe('<h1>Un</h1>\n')
  })
  it('garde les retours à la ligne simples', () => {
    expect(renderMarkdown('a\nb')).toContain('a<br>\nb')
  })
  it('rend les tableaux', () => {
    expect(renderMarkdown('| a | b |\n| --- | --- |\n| 1 | 2 |')).toContain('<td>1</td>')
  })
  it('rend les cases à cocher', () => {
    const html = renderMarkdown('- [ ] à faire\n- [x] fait\n- normal')
    expect(html).toContain('<li class="task"><input type="checkbox" disabled> à faire</li>')
    expect(html).toContain('<li class="task"><input type="checkbox" disabled checked> fait</li>')
    expect(html).toContain('<li>normal</li>')
  })
  it('ouvre les liens externes dans un nouvel onglet, pas les liens vers une note', () => {
    expect(renderMarkdown('[a](https://example.org)')).toContain('target="_blank" rel="noopener noreferrer"')
    expect(renderMarkdown('[a](:/abc)')).toContain('<a href=":/abc">a</a>')
  })
  it('affiche une image embarquée en style référence', () => {
    const html = renderMarkdown('![photo][img-1]\n\n[img-1]: data:image/png;base64,AAAA\n')
    expect(html).toBe('<p><img src="data:image/png;base64,AAAA" alt="photo"></p>\n')
  })
})

describe('images embarquées', () => {
  const def = (n: number) => `[img-${n}]: data:image/png;base64,AAAA\n`
  it('choisit le prochain numéro libre', () => {
    expect(nextImageLabel('')).toBe('img-1')
    expect(nextImageLabel(`![a][img-3]\n\n${def(3)}`)).toBe('img-4')
  })
  it('nettoie le nom de fichier', () => {
    expect(altText('capture [1].png')).toBe('capture  1')
    expect(altText('.png')).toBe('image')
  })
  it('retire les définitions qui ne servent plus', () => {
    expect(pruneImageDefinitions(`texte ![a][img-2]\n\n${def(1)}${def(2)}`)).toBe(`texte ![a][img-2]\n\n${def(2)}`)
    expect(pruneImageDefinitions(`texte\n\n${def(1)}`)).toBe('texte\n')
  })
  it('ne touche pas à une note sans image orpheline', () => {
    const text = `![a][img-1]\n\n\n\n${def(1)}\n\n\n`
    expect(pruneImageDefinitions(text)).toBe(text)
  })
  it('masque le base64', () => {
    expect(maskDataUrls(`a\n${'[img-1]: data:image/png;base64,' + 'A'.repeat(4096)}\nb`)).toBe('a\n[img-1]: (image, 3 ko)\nb')
  })
})
