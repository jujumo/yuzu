import { beforeEach, describe, expect, it } from 'vitest'
import { Offline, type Api } from './api'
import { Cache, MemoryBackend } from './cache'
import { Sync, type ConflictInfo, type Resolution } from './sync'

const bytes = (text: string) => new TextEncoder().encode(text)
const text = (data: Uint8Array | null | undefined) => (data ? new TextDecoder().decode(data) : null)

/** In-memory server, with the same rules as the real one. */
class FakeServer implements Api {
  files = new Map<string, { data: Uint8Array; version: string }>()
  online = true
  private counter = 0

  private check() {
    if (!this.online) throw new Offline()
  }
  /** Write made by another device. */
  set(id: string, content: string) {
    const version = `v${++this.counter}`
    this.files.set(id, { data: bytes(content), version })
    return version
  }
  content(id: string) {
    return text(this.files.get(id)?.data)
  }
  async list() {
    this.check()
    return [...this.files].map(([id, file]) => ({ id, version: file.version }))
  }
  async get(id: string) {
    this.check()
    return this.files.get(id) ?? null
  }
  async put(id: string, data: Uint8Array, base: string | null) {
    this.check()
    if ((this.files.get(id)?.version ?? null) !== base) return null
    return this.set(id, text(data)!)
  }
  async remove(id: string, base: string) {
    this.check()
    const current = this.files.get(id)
    if (!current) return true
    if (current.version !== base) return false
    this.files.delete(id)
    return true
  }
}

let server: FakeServer
let cache: Cache
let asked: ConflictInfo[]
let answer: Resolution | null
let sync: Sync

const edit = (id: string, content: string) =>
  cache.put(id, bytes(content), { base: cache.meta(id)?.base ?? null, pending: true, deleted: false })
const remove = (id: string) => cache.setMeta(id, { ...cache.meta(id)!, pending: true, deleted: true })
const local = async (id: string) => text(await cache.read(id))

beforeEach(async () => {
  server = new FakeServer()
  cache = await Cache.open(new MemoryBackend())
  asked = []
  answer = null
  let ids = 0
  sync = new Sync(server, cache, {
    resolve: async (conflict) => {
      asked.push(conflict)
      return answer
    },
    newId: () => `copy${++ids}`,
    makeCopy: async (data) => bytes(`${text(data)} (copy)`),
  })
})

describe('opening', () => {
  it('downloads new or changed notes and drops the missing ones', async () => {
    server.set('a', 'A1')
    server.set('b', 'B1')
    expect(await sync.open()).toBe('ok')
    expect(await local('a')).toBe('A1')

    server.set('a', 'A2')
    server.files.delete('b')
    server.set('c', 'C1')
    expect(await sync.open()).toBe('ok')
    expect(await local('a')).toBe('A2')
    expect(cache.ids().sort()).toEqual(['a', 'c'])
    expect(asked).toEqual([])
  })

  it('keeps the last known version if the server is unreachable', async () => {
    server.set('a', 'A1')
    await sync.open()
    server.online = false
    server.set('a', 'A2')
    expect(await sync.open()).toBe('offline')
    expect(await local('a')).toBe('A1')
  })

  it('sends the changes left pending', async () => {
    server.set('a', 'A1')
    await sync.open()
    server.online = false
    await edit('a', 'A2')
    await edit('n', 'N1')
    expect(await sync.push('a')).toBe('offline')
    expect(cache.meta('a')!.pending).toBe(true)

    server.online = true
    expect(await sync.open()).toBe('ok')
    expect(server.content('a')).toBe('A2')
    expect(server.content('n')).toBe('N1')
    expect(cache.meta('a')).toEqual({ base: server.files.get('a')!.version, pending: false, deleted: false })
  })

  it('asks again about a conflict left unresolved', async () => {
    server.set('a', 'A1')
    await sync.open()
    await edit('a', 'mine')
    server.set('a', 'other')
    expect(await sync.push('a')).toBe('conflict')
    expect(await sync.open()).toBe('conflict')
    expect(asked.length).toBe(2)
    expect(await local('a')).toBe('mine')
    expect(server.content('a')).toBe('other')

    answer = 'theirs'
    expect(await sync.open()).toBe('ok')
    expect(await local('a')).toBe('other')
  })
})

describe('end of editing', () => {
  beforeEach(async () => {
    server.set('a', 'A1')
    await sync.open()
  })

  it('sends the change when the server has not moved', async () => {
    await edit('a', 'A2')
    expect(await sync.push('a')).toBe('ok')
    expect(server.content('a')).toBe('A2')
    expect(cache.meta('a')!.pending).toBe(false)
    expect(asked).toEqual([])
  })

  it('creates a new note', async () => {
    await edit('n', 'N1')
    expect(await sync.push('n')).toBe('ok')
    expect(server.content('n')).toBe('N1')
  })

  it('conflict, "my version": replaces the server version', async () => {
    await edit('a', 'mine')
    server.set('a', 'other')
    answer = 'mine'
    expect(await sync.push('a')).toBe('ok')
    expect(text(asked[0].local)).toBe('mine')
    expect(text(asked[0].remote)).toBe('other')
    expect(server.content('a')).toBe('mine')
    expect(cache.meta('a')!.pending).toBe(false)
  })

  it('conflict, "server version": discards the local change', async () => {
    await edit('a', 'mine')
    server.set('a', 'other')
    answer = 'theirs'
    expect(await sync.push('a')).toBe('ok')
    expect(server.content('a')).toBe('other')
    expect(await local('a')).toBe('other')
    expect(cache.meta('a')!.pending).toBe(false)
  })

  it('conflict, "both": my version becomes a new note', async () => {
    await edit('a', 'mine')
    server.set('a', 'other')
    answer = 'both'
    expect(await sync.push('a')).toBe('ok')
    expect(server.content('a')).toBe('other')
    expect(await local('a')).toBe('other')
    expect(server.content('copy1')).toBe('mine (copy)')
    expect(await local('copy1')).toBe('mine (copy)')
  })

  it('conflict, "merged": the merged text replaces both versions', async () => {
    await edit('a', 'mine')
    server.set('a', 'other')
    answer = { merged: bytes('mine + other') }
    expect(await sync.push('a')).toBe('ok')
    expect(server.content('a')).toBe('mine + other')
    expect(await local('a')).toBe('mine + other')
    expect(cache.meta('a')!.pending).toBe(false)
  })

  it('conflict, "merged": asks again if the server moved during the merge', async () => {
    await edit('a', 'mine')
    server.set('a', 'other')
    const answers: (Resolution | null)[] = [{ merged: bytes('first merge') }, { merged: bytes('second merge') }]
    sync = new Sync(server, cache, {
      resolve: async (conflict) => {
        asked.push(conflict)
        if (asked.length === 1) server.set('a', 'other again') // another device writes meanwhile
        return answers.shift() ?? null
      },
      newId: () => 'unused',
    })
    expect(await sync.push('a')).toBe('ok')
    expect(text(asked[1].local)).toBe('first merge')
    expect(text(asked[1].remote)).toBe('other again')
    expect(server.content('a')).toBe('second merge')
  })

  it('unresolved conflict: nothing is lost, the note stays pending', async () => {
    await edit('a', 'mine')
    server.set('a', 'other')
    expect(await sync.push('a')).toBe('conflict')
    expect(await local('a')).toBe('mine')
    expect(server.content('a')).toBe('other')
    expect(cache.meta('a')!.pending).toBe(true)
  })

  it('deletes a note', async () => {
    await remove('a')
    expect(await sync.push('a')).toBe('ok')
    expect(server.files.has('a')).toBe(false)
    expect(cache.ids()).toEqual([])
  })

  it('changed here, deleted on the server: "my version" recreates it', async () => {
    await edit('a', 'mine')
    server.files.delete('a')
    answer = 'mine'
    expect(await sync.push('a')).toBe('ok')
    expect(asked[0].remote).toBeNull()
    expect(server.content('a')).toBe('mine')
  })

  it('deleted here, changed on the server: "server version" restores it', async () => {
    await remove('a')
    server.set('a', 'other')
    answer = 'theirs'
    expect(await sync.push('a')).toBe('ok')
    expect(asked[0].local).toBeNull()
    expect(await local('a')).toBe('other')
    expect(cache.meta('a')!.deleted).toBe(false)
  })

  it('deleted here, changed on the server: "my version" deletes it', async () => {
    await remove('a')
    server.set('a', 'other')
    answer = 'mine'
    expect(await sync.push('a')).toBe('ok')
    expect(server.files.has('a')).toBe(false)
    expect(cache.ids()).toEqual([])
  })

  it('deleted on both sides: no question asked', async () => {
    await remove('a')
    server.files.delete('a')
    expect(await sync.push('a')).toBe('ok')
    expect(asked).toEqual([])
    expect(cache.ids()).toEqual([])
  })

  it('server unreachable: sending is postponed', async () => {
    server.online = false
    await edit('a', 'A2')
    expect(await sync.push('a')).toBe('offline')
    expect(await local('a')).toBe('A2')
    expect(cache.meta('a')).toMatchObject({ pending: true })
    expect(server.content('a')).toBe('A1')
  })
})
