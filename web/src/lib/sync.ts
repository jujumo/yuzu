// Client/server synchronization, as described in ARCHITECTURE.md.
// The server is authoritative and refuses any write that is not based on its
// current version; when there is a conflict, the user decides.

import { Offline, type Api } from './api'
import type { Cache } from './cache'

/** merged: the (encrypted) text the user put together from both versions. */
export type Resolution = 'mine' | 'theirs' | 'both' | { merged: Uint8Array }

export interface ConflictInfo {
  id: string
  /** Encrypted local version; null if the note was deleted locally. */
  local: Uint8Array | null
  /** Encrypted server version; null if the note was deleted on the server. */
  remote: Uint8Array | null
}

/** ok: everything is synced. offline: server unreachable, changes stay pending.
 *  conflict: at least one conflict was not resolved by the user. */
export type Outcome = 'ok' | 'offline' | 'conflict'

export interface SyncOptions {
  /** Asks the user what to do; null = decide later. */
  resolve(conflict: ConflictInfo): Promise<Resolution | null>
  newId(): string
  /** Prepares the copy created by "keep both" (for example to change its title). */
  makeCopy?(local: Uint8Array): Promise<Uint8Array>
}

const SYNCED = { pending: false, deleted: false }

export class Sync {
  private queue: Promise<unknown> = Promise.resolve()

  constructor(
    private api: Api,
    private cache: Cache,
    private options: SyncOptions,
  ) {}

  /** On opening: sends the pending changes, then updates the cache. */
  open(): Promise<Outcome> {
    return this.run(() => this.refresh())
  }

  /** At the end of editing: sends a note's pending change. */
  push(id: string): Promise<Outcome> {
    return this.run(() => this.send(id))
  }

  // Only one sync at a time; an unreachable server is not an error.
  private run(job: () => Promise<Outcome>): Promise<Outcome> {
    const guarded = async (): Promise<Outcome> => {
      try {
        return await job()
      } catch (error) {
        if (error instanceof Offline) return 'offline'
        throw error
      }
    }
    const result = this.queue.then(guarded, guarded)
    this.queue = result.catch(() => {})
    return result
  }

  private async refresh(): Promise<Outcome> {
    let remote = await this.api.list()
    let outcome: Outcome = 'ok'

    const pending = this.cache.ids().filter((id) => this.cache.meta(id)!.pending)
    for (const id of pending) {
      if ((await this.send(id)) === 'conflict') outcome = 'conflict'
    }
    if (pending.length) remote = await this.api.list()

    const onServer = new Set<string>()
    for (const { id, version } of remote) {
      onServer.add(id)
      const meta = this.cache.meta(id)
      if (meta?.pending || meta?.base === version) continue
      const file = await this.api.get(id)
      if (file) await this.cache.put(id, file.data, { base: file.version, ...SYNCED })
      else onServer.delete(id)
    }
    for (const id of this.cache.ids()) {
      if (!onServer.has(id) && !this.cache.meta(id)!.pending) await this.cache.drop(id)
    }
    return outcome
  }

  private async send(id: string): Promise<Outcome> {
    const meta = this.cache.meta(id)
    if (!meta?.pending) return 'ok'

    if (meta.deleted) {
      if (meta.base === null || (await this.api.remove(id, meta.base))) {
        await this.cache.drop(id)
        return 'ok'
      }
      return this.conflict(id)
    }

    const data = await this.cache.read(id)
    if (!data) throw new Error(`inconsistent cache: note ${id} has no content`)
    const version = await this.api.put(id, data, meta.base)
    if (version === null) return this.conflict(id)
    await this.cache.setMeta(id, { base: version, ...SYNCED })
    return 'ok'
  }

  private async conflict(id: string): Promise<Outcome> {
    const meta = this.cache.meta(id)!
    const remote = await this.api.get(id)
    const local = meta.deleted ? null : await this.cache.read(id)

    const takeTheirs = async () => {
      if (remote) await this.cache.put(id, remote.data, { base: remote.version, ...SYNCED })
      else await this.cache.drop(id)
    }

    if (!local && !remote) {
      await takeTheirs() // deleted on both sides: nothing to decide
      return 'ok'
    }

    const choice = await this.options.resolve({ id, local, remote: remote?.data ?? null })
    if (choice === null) return 'conflict'

    if (typeof choice === 'object') {
      // like "my version", with the merged text: if the server moves again, the question comes back
      await this.cache.put(id, choice.merged, { base: remote?.version ?? null, pending: true, deleted: false })
      return this.send(id)
    }
    if (choice === 'theirs' || (choice === 'both' && !local)) {
      await takeTheirs()
      return 'ok'
    }
    if (choice === 'both' && local && remote) {
      const copyId = this.options.newId()
      const copy = this.options.makeCopy ? await this.options.makeCopy(local) : local
      await this.cache.put(copyId, copy, { base: null, pending: true, deleted: false })
      await takeTheirs()
      return this.send(copyId)
    }
    // "my version": start from the server's current version, then send again
    await this.cache.setMeta(id, { ...meta, base: remote?.version ?? null })
    return this.send(id)
  }
}
