import { describe, expect, it } from 'vitest'
import { altText, maskDataUrls, nextImageLabel, pruneImageDefinitions } from './embed'
import { renderMarkdown } from './render'

describe('Markdown rendering', () => {
  it('ignores the YAML header', () => {
    expect(renderMarkdown('---\ntitle: T\n---\n\n# One')).toBe('<h1>One</h1>\n')
  })
  it('keeps single line breaks', () => {
    expect(renderMarkdown('a\nb')).toContain('a<br>\nb')
  })
  it('renders tables', () => {
    expect(renderMarkdown('| a | b |\n| --- | --- |\n| 1 | 2 |')).toContain('<td>1</td>')
  })
  it('renders checkboxes', () => {
    const html = renderMarkdown('- [ ] to do\n- [x] done\n- normal')
    expect(html).toContain('<li class="task"><input type="checkbox" disabled> to do</li>')
    expect(html).toContain('<li class="task"><input type="checkbox" disabled checked> done</li>')
    expect(html).toContain('<li>normal</li>')
  })
  it('opens external links in a new tab, but not links to a note', () => {
    expect(renderMarkdown('[a](https://example.org)')).toContain('target="_blank" rel="noopener noreferrer"')
    expect(renderMarkdown('[a](:/abc)')).toContain('<a href=":/abc">a</a>')
  })
  it('shows an embedded image in reference style', () => {
    const html = renderMarkdown('![photo][img-1]\n\n[img-1]: data:image/png;base64,AAAA\n')
    expect(html).toBe('<p><img src="data:image/png;base64,AAAA" alt="photo"></p>\n')
  })
})

describe('embedded images', () => {
  const def = (n: number) => `[img-${n}]: data:image/png;base64,AAAA\n`
  it('picks the next free number', () => {
    expect(nextImageLabel('')).toBe('img-1')
    expect(nextImageLabel(`![a][img-3]\n\n${def(3)}`)).toBe('img-4')
  })
  it('cleans up the file name', () => {
    expect(altText('capture [1].png')).toBe('capture  1')
    expect(altText('.png')).toBe('image')
  })
  it('removes definitions that are no longer used', () => {
    expect(pruneImageDefinitions(`text ![a][img-2]\n\n${def(1)}${def(2)}`)).toBe(`text ![a][img-2]\n\n${def(2)}`)
    expect(pruneImageDefinitions(`text\n\n${def(1)}`)).toBe('text\n')
  })
  it('leaves a note without orphan images untouched', () => {
    const text = `![a][img-1]\n\n\n\n${def(1)}\n\n\n`
    expect(pruneImageDefinitions(text)).toBe(text)
  })
  it('masks the base64', () => {
    expect(maskDataUrls(`a\n${'[img-1]: data:image/png;base64,' + 'A'.repeat(4096)}\nb`)).toBe('a\n[img-1]: (image, 3 KB)\nb')
  })
})
