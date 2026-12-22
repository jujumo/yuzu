// Local cache: the encrypted files as they are on the server, plus, for each one,
// the server version it is based on and a "pending" flag.

export interface FileBackend {
  read(name: string): Promise<Uint8Array | null>
  write(name: string, data: Uint8Array): Promise<void>
  remove(name: string): Promise<void>
}

export class MemoryBackend implements FileBackend {
  files = new Map<string, Uint8Array>()
  async read(name: string) {
    return this.files.get(name) ?? null
  }
  async write(name: string, data: Uint8Array) {
    this.files.set(name, data)
  }
  async remove(name: string) {
    this.files.delete(name)
  }
}

const notFound = (error: unknown) => (error as DOMException)?.name === 'NotFoundError'

/** The browser's Origin Private File System. */
export class OpfsBackend implements FileBackend {
  private constructor(private dir: FileSystemDirectoryHandle) {}

  static async open(name = 'yuzu') {
    const root = await navigator.storage.getDirectory()
    return new OpfsBackend(await root.getDirectoryHandle(name, { create: true }))
  }

  async read(name: string) {
    try {
      const handle = await this.dir.getFileHandle(name)
      return new Uint8Array(await (await handle.getFile()).arrayBuffer())
    } catch (error) {
      if (notFound(error)) return null
      throw error
    }
  }

  async write(name: string, data: Uint8Array) {
    const handle = await this.dir.getFileHandle(name, { create: true })
    const writable = await handle.createWritable()
    await writable.write(data as FileSystemWriteChunkType)
    await writable.close()
  }

  async remove(name: string) {
    try {
      await this.dir.removeEntry(name)
    } catch (error) {
      if (!notFound(error)) throw error
    }
  }
}

export interface Meta {
  /** Server version the local copy is based on; null if the note was never sent there. */
  base: string | null
  /** Changed locally, not yet accepted by the server. */
  pending: boolean
  /** The pending change is a deletion. */
  deleted: boolean
}

const META_FILE = 'meta.json'
const VAULT_KEY_FILE = 'vault-key.age'
const LEGACY_VAULT_KEY_FILE = 'identity.age' // name used by the first prototype
const noteFile = (id: string) => `note-${id}.md.age`

export class Cache {
  private constructor(
    private backend: FileBackend,
    private metas: Map<string, Meta>,
  ) {}

  static async open(backend: FileBackend) {
    const raw = await backend.read(META_FILE)
    const metas = raw ? (JSON.parse(new TextDecoder().decode(raw)) as Record<string, Meta>) : {}
    return new Cache(backend, new Map(Object.entries(metas)))
  }

  private saveMetas() {
    const json = JSON.stringify(Object.fromEntries(this.metas))
    return this.backend.write(META_FILE, new TextEncoder().encode(json))
  }

  ids() {
    return [...this.metas.keys()]
  }

  meta(id: string) {
    return this.metas.get(id)
  }

  read(id: string) {
    return this.backend.read(noteFile(id))
  }

  async put(id: string, data: Uint8Array, meta: Meta) {
    await this.backend.write(noteFile(id), data)
    await this.setMeta(id, meta)
  }

  async setMeta(id: string, meta: Meta) {
    this.metas.set(id, meta)
    await this.saveMetas()
  }

  async drop(id: string) {
    this.metas.delete(id)
    await this.saveMetas()
    await this.backend.remove(noteFile(id))
  }

  async readVaultKey() {
    return (await this.backend.read(VAULT_KEY_FILE)) ?? (await this.backend.read(LEGACY_VAULT_KEY_FILE))
  }

  async writeVaultKey(data: Uint8Array) {
    await this.backend.write(VAULT_KEY_FILE, data)
    await this.backend.remove(LEGACY_VAULT_KEY_FILE)
  }

  async clear() {
    for (const id of this.ids()) await this.backend.remove(noteFile(id))
    this.metas.clear()
    await this.backend.remove(META_FILE)
    await this.backend.remove(VAULT_KEY_FILE)
    await this.backend.remove(LEGACY_VAULT_KEY_FILE)
  }
}
