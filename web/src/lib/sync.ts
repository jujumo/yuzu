// Synchronisation client/serveur, telle que décrite dans docs/estimation.md.
// Le serveur fait référence et refuse toute écriture qui n'est pas basée sur
// sa version courante ; en cas de conflit, c'est l'utilisateur qui tranche.

import { Offline, type Api } from './api'
import type { Cache } from './cache'

export type Resolution = 'mine' | 'theirs' | 'both'

export interface ConflictInfo {
  id: string
  /** Version locale chiffrée ; null si la note a été supprimée localement. */
  local: Uint8Array | null
  /** Version du serveur chiffrée ; null si la note a été supprimée sur le serveur. */
  remote: Uint8Array | null
}

/** ok : tout est synchronisé. offline : serveur injoignable, les envois restent en attente.
 *  conflict : au moins un conflit n'a pas été tranché par l'utilisateur. */
export type Outcome = 'ok' | 'offline' | 'conflict'

export interface SyncOptions {
  /** Demande à l'utilisateur quoi faire ; null = décider plus tard. */
  resolve(conflict: ConflictInfo): Promise<Resolution | null>
  newId(): string
  /** Prépare la copie créée par « garder les deux » (par exemple pour changer son titre). */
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

  /** À l'ouverture : envoie les modifications en attente, puis met le cache à jour. */
  open(): Promise<Outcome> {
    return this.run(() => this.refresh())
  }

  /** En fin d'édition : envoie la modification en attente d'une note. */
  push(id: string): Promise<Outcome> {
    return this.run(() => this.send(id))
  }

  // Une seule synchro à la fois ; un serveur injoignable n'est pas une erreur.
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
    if (!data) throw new Error(`cache incohérent : la note ${id} n'a pas de contenu`)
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
      await takeTheirs() // supprimée des deux côtés : rien à trancher
      return 'ok'
    }

    const choice = await this.options.resolve({ id, local, remote: remote?.data ?? null })
    if (choice === null) return 'conflict'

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
    // « ma version » : repartir de la version courante du serveur, puis renvoyer
    await this.cache.setMeta(id, { ...meta, base: remote?.version ?? null })
    return this.send(id)
  }
}
