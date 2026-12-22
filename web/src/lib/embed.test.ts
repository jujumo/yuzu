import { describe, expect, it } from 'vitest'
import { relabelImages } from './embed'

const A = 'data:image/png;base64,AAAA'
const B = 'data:image/png;base64,BBBB'

describe('relabelImages', () => {
  it('renames my image when the other version uses its label for another image', () => {
    const mine = `![cat][img-1]\n![dog][img-2]\n\n[img-1]: ${A}\n[img-2]: ${A}\n`
    const theirs = `![cat][img-1]\n![bird][img-2]\n\n[img-1]: ${A}\n[img-2]: ${B}\n`
    expect(relabelImages(mine, theirs)).toBe(`![cat][img-1]\n![dog][img-3]\n\n[img-1]: ${A}\n[img-3]: ${A}\n`)
  })

  it('leaves the text alone when no label clashes', () => {
    const mine = `![cat][img-1]\n![dog][img-2]\n\n[img-1]: ${A}\n[img-2]: ${B}\n`
    expect(relabelImages(mine, `![cat][img-1]\n\n[img-1]: ${A}\n`)).toBe(mine)
  })
})
