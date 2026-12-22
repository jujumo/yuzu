import { beforeEach, describe, expect, it } from 'vitest'
import { Offline, type Api } from './api'
import { Cache, MemoryBackend } from './cache'
import { Sync, type ConflictInfo, type Resolution } from './sync'

const bytes = (text: string) => new TextEncoder().encode(text)
const text = (data: Uint8Array | null | undefined) => (data ? new TextDecoder().decode(data) : null)

/** Serveur en mémoire, avec les mêmes règles que le vrai. */
class FakeServer implements Api {
  files = new Map<string, { data: Uint8Array; version: string }>()
  online = true
  private counter = 0

  private check() {
    if (!this.online) throw new Offline()
  }
  /** Écriture faite par un autre appareil. */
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
    newId: () => `copie${++ids}`,
    makeCopy: async (data) => bytes(`${text(data)} (copie)`),
  })
})

describe('ouverture', () => {
  it('télécharge les notes nouvelles ou modifiées et retire les disparues', async () => {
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

  it('garde la dernière version connue si le serveur est injoignable', async () => {
    server.set('a', 'A1')
    await sync.open()
    server.online = false
    server.set('a', 'A2')
    expect(await sync.open()).toBe('offline')
    expect(await local('a')).toBe('A1')
  })

  it('envoie les modifications restées en attente', async () => {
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

  it('repose la question pour un conflit laissé en suspens', async () => {
    server.set('a', 'A1')
    await sync.open()
    await edit('a', 'mienne')
    server.set('a', 'autre')
    expect(await sync.push('a')).toBe('conflict')
    expect(await sync.open()).toBe('conflict')
    expect(asked.length).toBe(2)
    expect(await local('a')).toBe('mienne')
    expect(server.content('a')).toBe('autre')

    answer = 'theirs'
    expect(await sync.open()).toBe('ok')
    expect(await local('a')).toBe('autre')
  })
})

describe('fin d\'édition', () => {
  beforeEach(async () => {
    server.set('a', 'A1')
    await sync.open()
  })

  it('envoie la modification quand le serveur n\'a pas bougé', async () => {
    await edit('a', 'A2')
    expect(await sync.push('a')).toBe('ok')
    expect(server.content('a')).toBe('A2')
    expect(cache.meta('a')!.pending).toBe(false)
    expect(asked).toEqual([])
  })

  it('crée une nouvelle note', async () => {
    await edit('n', 'N1')
    expect(await sync.push('n')).toBe('ok')
    expect(server.content('n')).toBe('N1')
  })

  it('conflit, « ma version » : remplace celle du serveur', async () => {
    await edit('a', 'mienne')
    server.set('a', 'autre')
    answer = 'mine'
    expect(await sync.push('a')).toBe('ok')
    expect(text(asked[0].local)).toBe('mienne')
    expect(text(asked[0].remote)).toBe('autre')
    expect(server.content('a')).toBe('mienne')
    expect(cache.meta('a')!.pending).toBe(false)
  })

  it('conflit, « celle du serveur » : abandonne la modification locale', async () => {
    await edit('a', 'mienne')
    server.set('a', 'autre')
    answer = 'theirs'
    expect(await sync.push('a')).toBe('ok')
    expect(server.content('a')).toBe('autre')
    expect(await local('a')).toBe('autre')
    expect(cache.meta('a')!.pending).toBe(false)
  })

  it('conflit, « les deux » : ma version devient une nouvelle note', async () => {
    await edit('a', 'mienne')
    server.set('a', 'autre')
    answer = 'both'
    expect(await sync.push('a')).toBe('ok')
    expect(server.content('a')).toBe('autre')
    expect(await local('a')).toBe('autre')
    expect(server.content('copie1')).toBe('mienne (copie)')
    expect(await local('copie1')).toBe('mienne (copie)')
  })

  it('conflit non tranché : rien n\'est perdu, la note reste en attente', async () => {
    await edit('a', 'mienne')
    server.set('a', 'autre')
    expect(await sync.push('a')).toBe('conflict')
    expect(await local('a')).toBe('mienne')
    expect(server.content('a')).toBe('autre')
    expect(cache.meta('a')!.pending).toBe(true)
  })

  it('supprime une note', async () => {
    await remove('a')
    expect(await sync.push('a')).toBe('ok')
    expect(server.files.has('a')).toBe(false)
    expect(cache.ids()).toEqual([])
  })

  it('modifiée ici, supprimée sur le serveur : « ma version » la recrée', async () => {
    await edit('a', 'mienne')
    server.files.delete('a')
    answer = 'mine'
    expect(await sync.push('a')).toBe('ok')
    expect(asked[0].remote).toBeNull()
    expect(server.content('a')).toBe('mienne')
  })

  it('supprimée ici, modifiée sur le serveur : « celle du serveur » la restaure', async () => {
    await remove('a')
    server.set('a', 'autre')
    answer = 'theirs'
    expect(await sync.push('a')).toBe('ok')
    expect(asked[0].local).toBeNull()
    expect(await local('a')).toBe('autre')
    expect(cache.meta('a')!.deleted).toBe(false)
  })

  it('supprimée ici, modifiée sur le serveur : « ma version » la supprime', async () => {
    await remove('a')
    server.set('a', 'autre')
    answer = 'mine'
    expect(await sync.push('a')).toBe('ok')
    expect(server.files.has('a')).toBe(false)
    expect(cache.ids()).toEqual([])
  })

  it('supprimée des deux côtés : aucune question', async () => {
    await remove('a')
    server.files.delete('a')
    expect(await sync.push('a')).toBe('ok')
    expect(asked).toEqual([])
    expect(cache.ids()).toEqual([])
  })

  it('serveur injoignable : l\'envoi est repoussé', async () => {
    server.online = false
    await edit('a', 'A2')
    expect(await sync.push('a')).toBe('offline')
    expect(await local('a')).toBe('A2')
    expect(cache.meta('a')).toMatchObject({ pending: true })
    expect(server.content('a')).toBe('A1')
  })
})
