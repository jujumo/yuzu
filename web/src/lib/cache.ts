// Cache local : les fichiers chiffrés tels que sur le serveur, plus pour chacun
// la version du serveur sur laquelle il est basé et une marque « en attente ».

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

/** Origin Private File System du navigateur. */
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
  /** Version du serveur sur laquelle la copie locale est basée ; null si la note n'y a jamais été envoyée. */
  base: string | null
  /** Modifiée localement, pas encore acceptée par le serveur. */
  pending: boolean
  /** La modification en attente est une suppression. */
  deleted: boolean
}

const META_FILE = 'meta.json'
const IDENTITY_FILE = 'identity.age'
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

  readIdentity() {
    return this.backend.read(IDENTITY_FILE)
  }

  writeIdentity(data: Uint8Array) {
    return this.backend.write(IDENTITY_FILE, data)
  }

  async clear() {
    for (const id of this.ids()) await this.backend.remove(noteFile(id))
    this.metas.clear()
    await this.backend.remove(META_FILE)
    await this.backend.remove(IDENTITY_FILE)
  }
}
