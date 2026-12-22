<script lang="ts">
  import ConflictDialog from './ConflictDialog.svelte'
  import Editor from './Editor.svelte'
  import Markdown from './Markdown.svelte'
  import Unlock from './Unlock.svelte'
  import { HttpApi, Offline, Unauthorized } from './lib/api'
  import { Cache, OpfsBackend } from './lib/cache'
  import { pruneImageDefinitions } from './lib/embed'
  import { createIdentity, deriveToken, newSalt, unlockIdentity, Vault, WrongPassword } from './lib/crypto'
  import { newId, newNoteText, titleOf, withTitleSuffix } from './lib/notes'
  import { Sync, type ConflictInfo, type Outcome, type Resolution } from './lib/sync'

  interface Note {
    id: string
    text: string
    title: string
    pending: boolean
  }
  interface Session {
    cache: Cache
    vault: Vault
    sync: Sync
  }
  interface PendingConflict {
    title: string
    mine: string | null
    theirs: string | null
    choose: (choice: Resolution | null) => void
  }

  const sameBytes = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((byte, i) => byte === b[i])

  let session = $state.raw<Session | null>(null)
  let notes = $state<Note[]>([])
  let selectedId = $state<string | null>(null)
  let draft = $state<string | null>(null) // non null = mode édition
  let status = $state<Outcome | 'syncing'>('ok')
  let conflict = $state<PendingConflict | null>(null)
  let error = $state('')

  let selected = $derived(notes.find((note) => note.id === selectedId) ?? null)
  let pendingCount = $derived(notes.filter((note) => note.pending).length)
  let linkable = $derived(notes.filter((note) => note.id !== selectedId).map(({ id, title }) => ({ id, title })))

  const SALT_KEY = 'yuzu.salt' // gardé pour redériver le jeton quand on déverrouille hors ligne

  async function unlock(password: string, create: boolean): Promise<'ok' | 'create'> {
    const api = new HttpApi()
    const cache = await Cache.open(await OpfsBackend.open())
    navigator.storage.persist?.().catch(() => {})

    let file: Uint8Array | null
    let identity: string
    try {
      let salt = await api.getSalt()
      if (salt === null) {
        // aucun coffre sur le serveur : le créer, après confirmation du mot de passe
        if (!create) return 'create'
        salt = newSalt()
        api.token = await deriveToken(password, salt)
        const created = await createIdentity(password)
        if (!(await api.setup(salt, api.token, created.file))) throw new Error('Un coffre vient d\'être créé par un autre appareil. Réessaie.')
        file = created.file
      } else {
        api.token = await deriveToken(password, salt)
        try {
          file = (await api.getIdentity())?.data ?? null
        } catch (e) {
          throw e instanceof Unauthorized ? new WrongPassword('mot de passe incorrect') : e
        }
        if (!file) throw new Error('Le serveur n\'a plus la clé du coffre (identity.age).')
      }
      localStorage.setItem(SALT_KEY, salt)
      const cached = await cache.readIdentity()
      if (!cached || !sameBytes(cached, file)) {
        await cache.clear() // le cache appartenait à un autre coffre
        await cache.writeIdentity(file)
      }
    } catch (e) {
      if (!(e instanceof Offline)) throw e
      const salt = localStorage.getItem(SALT_KEY)
      file = await cache.readIdentity()
      if (!file || !salt) throw new Error('Serveur injoignable, et aucune copie locale du coffre sur cet appareil.')
      api.token = await deriveToken(password, salt)
    }
    identity = await unlockIdentity(file, password)

    const vault = await Vault.open(identity)
    const sync = new Sync(api, cache, {
      newId,
      resolve: (info) => askUser(vault, info),
      makeCopy: async (data) => vault.encrypt(withTitleSuffix(await vault.decrypt(data), '(copie en conflit)')),
    })
    session = { cache, vault, sync }
    await synchronize()
    return 'ok'
  }

  function lock() {
    session = null
    notes = []
    selectedId = null
    draft = null
    conflict = null
    error = ''
  }

  async function askUser(vault: Vault, info: ConflictInfo): Promise<Resolution | null> {
    const mine = info.local && (await vault.decrypt(info.local))
    const theirs = info.remote && (await vault.decrypt(info.remote))
    return new Promise((resolve) => {
      conflict = {
        title: titleOf(mine ?? theirs ?? ''),
        mine,
        theirs,
        choose: (choice) => {
          conflict = null
          resolve(choice)
        },
      }
    })
  }

  async function loadNotes({ cache, vault }: Session) {
    const loaded: Note[] = []
    for (const id of cache.ids()) {
      const meta = cache.meta(id)!
      const data = meta.deleted ? null : await cache.read(id)
      if (!data) continue
      const text = await vault.decrypt(data)
      loaded.push({ id, text, title: titleOf(text), pending: meta.pending })
    }
    notes = loaded.sort((a, b) => a.title.localeCompare(b.title, 'fr'))
    if (selectedId && !loaded.some((note) => note.id === selectedId)) selectedId = null
  }

  /** Lance une synchro puis recharge les notes depuis le cache. */
  async function withSync(job: (current: Session) => Promise<Outcome>) {
    const current = session
    if (!current) return
    status = 'syncing'
    error = ''
    try {
      const outcome = await job(current)
      if (session !== current) return
      status = outcome
    } catch (e) {
      status = 'offline'
      error = e instanceof Error ? e.message : String(e)
    }
    if (session === current) await loadNotes(current)
  }

  const synchronize = () => withSync(({ sync }) => sync.open())

  async function save(id: string, text: string) {
    await withSync(async ({ cache, vault, sync }) => {
      const base = cache.meta(id)?.base ?? null
      await cache.put(id, await vault.encrypt(text), { base, pending: true, deleted: false })
      return sync.push(id)
    })
  }

  async function createNote() {
    const id = newId()
    const text = newNoteText()
    selectedId = id
    await save(id, text)
    if (selectedId === id) draft = text
  }

  async function finishEditing() {
    const note = selected
    const text = draft === null ? null : pruneImageDefinitions(draft)
    draft = null
    if (note && text !== null && text !== note.text) await save(note.id, text)
  }

  async function deleteNote() {
    const note = selected
    if (!note || !confirm(`Supprimer « ${note.title} » ?`)) return
    draft = null
    selectedId = null
    await withSync(async ({ cache, sync }) => {
      await cache.setMeta(note.id, { ...cache.meta(note.id)!, pending: true, deleted: true })
      return sync.push(note.id)
    })
  }

  function select(id: string) {
    if (draft !== null) return
    selectedId = id
  }

  /** Suit un lien `:/id` vers une autre note. */
  function openNote(id: string) {
    if (notes.some((note) => note.id === id)) selectedId = id
    else error = 'La note visée par ce lien n\'existe plus.'
  }
</script>

{#if !session}
  <Unlock onunlock={unlock} />
{:else}
  <div class={['app', selected && 'has-selection']}>
    <aside>
      <header>
        <strong>yuzu</strong>
        <button onclick={createNote} disabled={draft !== null}>Nouvelle note</button>
      </header>
      <ul>
        {#each notes as note (note.id)}
          <li>
            <button class={['note', note.id === selectedId && 'active']} onclick={() => select(note.id)}>
              {note.title}
              {#if note.pending}<span class="pending" title="Pas encore envoyée au serveur">●</span>{/if}
            </button>
          </li>
        {:else}
          <li class="muted empty">Aucune note.</li>
        {/each}
      </ul>
      <footer>
        <span class={['status', (status === 'offline' || status === 'conflict') && 'warning']}>
          {#if status === 'syncing'}Synchronisation…
          {:else if status === 'offline'}Serveur injoignable
          {:else if status === 'conflict'}Conflit à résoudre
          {:else}Synchronisé{/if}
          {#if pendingCount && status !== 'syncing'}· {pendingCount} en attente{/if}
        </span>
        <button onclick={synchronize} disabled={status === 'syncing' || draft !== null}>Synchroniser</button>
        <button onclick={lock}>Verrouiller</button>
      </footer>
    </aside>

    <main>
      {#if error}<p class="error">{error}</p>{/if}
      {#if selected}
        <header>
          <button class="back" onclick={() => (selectedId = null)} disabled={draft !== null}>←</button>
          <h1>{selected.title}</h1>
          {#if draft === null}
            <button class="primary" onclick={() => (draft = selected.text)}>Modifier</button>
            <button class="danger" onclick={deleteNote}>Supprimer</button>
          {:else}
            <button class="primary" onclick={finishEditing}>Terminer</button>
            <button onclick={() => (draft = null)}>Annuler</button>
          {/if}
        </header>
        {#if draft === null}
          <article><Markdown text={selected.text} onnote={openNote} /></article>
        {:else}
          {#key selected.id}
            <Editor value={draft} onchange={(value) => (draft = value)} notes={linkable} />
          {/key}
        {/if}
      {:else}
        <p class="muted placeholder">Choisis une note, ou crées-en une.</p>
      {/if}
    </main>
  </div>

  {#if conflict}
    <ConflictDialog title={conflict.title} mine={conflict.mine} theirs={conflict.theirs} onchoice={conflict.choose} />
  {/if}
{/if}

<style>
  .app { display: grid; grid-template-columns: 18rem 1fr; height: 100%; }
  aside { display: flex; flex-direction: column; border-right: 1px solid var(--border); min-height: 0; }
  aside header, aside footer { padding: 0.7rem; display: flex; gap: 0.5rem; align-items: center; flex-wrap: wrap; }
  aside header { justify-content: space-between; border-bottom: 1px solid var(--border); }
  aside header strong { color: var(--accent); font-size: 1.2rem; }
  aside footer { border-top: 1px solid var(--border); }
  .status { flex-basis: 100%; font-size: 0.85rem; color: var(--muted); }
  .status.warning { color: var(--danger); }
  ul { list-style: none; margin: 0; padding: 0.4rem; overflow: auto; flex: 1; }
  .note { width: 100%; text-align: left; border-color: transparent; background: none; }
  .note.active { background: var(--panel); border-color: var(--border); }
  .pending { color: var(--accent); }
  .empty { padding: 0.6rem; }
  main { display: flex; flex-direction: column; min-width: 0; min-height: 0; }
  main header { display: flex; gap: 0.5rem; align-items: center; padding: 0.7rem 1rem; border-bottom: 1px solid var(--border); }
  main h1 { flex: 1; margin: 0; font-size: 1.2rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .back { display: none; }
  article { padding: 1rem 1.5rem; overflow: auto; flex: 1; }
  .placeholder, main > .error { padding: 1rem 1.5rem; margin: 0; }

  @media (max-width: 700px) {
    .app { grid-template-columns: 1fr; }
    .app.has-selection aside { display: none; }
    .app:not(.has-selection) main { display: none; }
    .back { display: inline-block; }
  }
</style>
