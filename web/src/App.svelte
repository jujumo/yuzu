<script lang="ts">
  import ConflictDialog, { type ConflictChoice } from './ConflictDialog.svelte'
  import Editor from './Editor.svelte'
  import Markdown from './Markdown.svelte'
  import { ago } from './lib/ago'
  import SyncIcon, { type SyncState } from './SyncIcon.svelte'
  import Unlock from './Unlock.svelte'
  import { HttpApi, Offline, Unauthorized, type Api } from './lib/api'
  import { Cache } from './lib/cache'
  import { pruneImageDefinitions, relabelImages } from './lib/embed'
  import { createVaultKey, deriveToken, newSalt, unlockVaultKey, Vault, WrongPassword } from './lib/crypto'
  import { bodyOf, newId, newNoteText, titleOf, withTitleSuffix } from './lib/notes'
  import { openBackend, platformFetch } from './lib/platform'
  import { rememberServer, serverUrl } from './lib/server'
  import { getSetting, setSetting } from './lib/settings'
  import { Sync, type ConflictInfo, type Outcome, type Resolution } from './lib/sync'

  interface Note {
    id: string
    text: string
    title: string
    pending: boolean
  }
  interface Session {
    api: Api
    cache: Cache
    vault: Vault
    sync: Sync
  }
  interface PendingConflict {
    title: string
    mine: string | null
    theirs: string | null
    choose: (choice: ConflictChoice | null) => void
  }

  const sameBytes = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((byte, i) => byte === b[i])

  let session = $state.raw<Session | null>(null)
  let notes = $state<Note[]>([])
  let selectedId = $state<string | null>(null)
  let draft = $state<string | null>(null) // non-null = editing mode
  let status = $state<Outcome | 'syncing'>('ok')
  let conflict = $state<PendingConflict | null>(null)
  /** When the last sync succeeded, remembered between launches, and the clock its age is shown against. */
  const SYNCED_AT_KEY = 'yuzu.syncedAt'
  let syncedAt = $state<number | null>(null)
  let now = $state(Date.now())
  $effect(() => {
    const timer = setInterval(() => (now = Date.now()), 30_000)
    return () => clearInterval(timer)
  })
  let error = $state('')

  /** Debug tools: in development (npm run dev) and in debug builds (make debug). */
  const DEBUG = import.meta.env.DEV || import.meta.env.MODE === 'debug'

  let selected = $derived(notes.find((note) => note.id === selectedId) ?? null)
  let pendingCount = $derived(notes.filter((note) => note.pending).length)
  let linkable = $derived(notes.filter((note) => note.id !== selectedId).map(({ id, title }) => ({ id, title })))

  function syncState(note: Note): SyncState {
    if (note.id === selectedId && draft !== null && draft !== note.text) return 'draft'
    return note.pending ? 'local' : 'synced'
  }

  const SALT_KEY = 'yuzu.salt' // kept to derive the token again when unlocking offline

  /** Emptying the cache loses the changes that no server has received: ask first. */
  function confirmDiscard(cache: Cache) {
    const count = cache.ids().filter((id) => cache.meta(id)!.pending).length
    if (!count) return
    const question = `This server has another vault. ${count} change(s) on this device were never synced and will be lost. Continue?`
    if (!confirm(question)) throw new Error('Cancelled: the notes on this device were kept.')
  }

  async function unlock(password: string, create: boolean, server: string): Promise<'ok' | 'create'> {
    const api = new HttpApi(server, platformFetch)
    const cache = await Cache.open(await openBackend())
    // For the webapp's cache. The Linux application's webview has no navigator.storage; its cache is on disk.
    navigator.storage?.persist?.().catch(() => {})

    let file: Uint8Array | null
    let identity: string
    try {
      let salt = await api.getSalt()
      if (salt === null) {
        // no vault on the server: create it, once the password is confirmed
        if (!create) return 'create'
        confirmDiscard(cache)
        salt = newSalt()
        api.token = await deriveToken(password, salt)
        const created = await createVaultKey(password)
        if (!(await api.setup(salt, api.token, created.file))) throw new Error('Another device has just created a vault. Try again.')
        file = created.file
      } else {
        api.token = await deriveToken(password, salt)
        try {
          file = (await api.getVaultKey())?.data ?? null
        } catch (e) {
          throw e instanceof Unauthorized ? new WrongPassword('wrong password') : e
        }
        if (!file) throw new Error('The server no longer has the vault key (vault-key.age).')
      }
      const cached = await cache.readVaultKey()
      if (!cached || !sameBytes(cached, file)) {
        if (!create) confirmDiscard(cache)
        await cache.clear() // the cache belonged to another vault
        await setSetting(SYNCED_AT_KEY, '')
        await cache.writeVaultKey(file)
      }
      // only now: until here, the cache belongs to the previous server
      await setSetting(SALT_KEY, salt)
      await rememberServer(server)
    } catch (e) {
      if (!(e instanceof Offline)) throw e
      if (server !== serverUrl()) throw new Error(`Server unreachable: ${server}${e.reason && ` (${e.reason})`}`)
      const salt = getSetting(SALT_KEY)
      file = await cache.readVaultKey()
      if (!file || !salt) throw new Error('Server unreachable, and no local copy of the vault on this device.')
      api.token = await deriveToken(password, salt)
    }
    identity = await unlockVaultKey(file, password)

    const vault = await Vault.open(identity)
    const sync = new Sync(api, cache, {
      newId,
      resolve: (info) => askUser(vault, info),
      makeCopy: async (data) => vault.encrypt(withTitleSuffix(await vault.decrypt(data), '(conflicted copy)')),
    })
    syncedAt = Number(getSetting(SYNCED_AT_KEY)) || null
    session = { api, cache, vault, sync }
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
    const theirs = info.remote && (await vault.decrypt(info.remote))
    const local = info.local && (await vault.decrypt(info.local))
    const mine = local !== null && theirs !== null ? relabelImages(local, theirs) : local
    return new Promise((resolve, reject) => {
      conflict = {
        title: titleOf(mine ?? theirs ?? ''),
        mine,
        theirs,
        choose: (choice) => {
          conflict = null
          if (choice === null || typeof choice === 'string') return resolve(choice)
          const text = pruneImageDefinitions(choice.text)
          if (text === theirs || choice.text === theirs) return resolve('theirs') // nothing to send
          vault.encrypt(text).then((merged) => resolve({ merged }), reject)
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
    notes = loaded.sort((a, b) => a.title.localeCompare(b.title, 'en'))
    if (selectedId && !loaded.some((note) => note.id === selectedId)) selectedId = null
  }

  /** Runs a sync, then reloads the notes from the cache. */
  async function withSync(job: (current: Session) => Promise<Outcome>) {
    const current = session
    if (!current) return
    status = 'syncing'
    error = ''
    try {
      const outcome = await job(current)
      if (session !== current) return
      status = outcome
      if (outcome === 'ok') {
        syncedAt = now = Date.now()
        // not remembered if this fails: the sync itself succeeded
        await setSetting(SYNCED_AT_KEY, String(syncedAt)).catch(() => {})
      }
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
      // show it as saved locally without waiting for the server
      const note = notes.find((n) => n.id === id)
      if (note) Object.assign(note, { text, title: titleOf(text), pending: true })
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
    if (!note || !confirm(`Delete “${note.title}”?`)) return
    draft = null
    selectedId = null
    await withSync(async ({ cache, sync }) => {
      await cache.setMeta(note.id, { ...cache.meta(note.id)!, pending: true, deleted: true })
      return sync.push(note.id)
    })
  }

  /** Debug: rewrites the selected note on the server as another device would,
   *  then changes it here too, so that sending it runs into a conflict. */
  async function makeConflict() {
    const note = selected
    if (!note || !session) return
    const { api, cache, vault } = session
    const lines = note.text.replace(/\n+$/, '').split('\n')
    const body = lines.length - bodyOf(note.text).replace(/\n+$/, '').split('\n').length
    const first = lines.findIndex((line, i) => i >= body && line.trim() !== '')
    const variant = (who: string) =>
      [...lines.map((line, i) => (i === first ? `${line} (changed ${who})` : line)), '', `Line added ${who}.`, ''].join('\n')
    try {
      const version = await api.put(note.id, await vault.encrypt(variant('on the server')), cache.meta(note.id)?.base ?? null)
      if (version === null) throw new Error('Debug: sync this note first, it is already out of date.')
    } catch (e) {
      error = e instanceof Error ? e.message : String(e)
      return
    }
    await save(note.id, variant('on this device'))
  }

  function select(id: string) {
    if (draft !== null) return
    selectedId = id
  }

  /** Follows a `:/id` link to another note. */
  function openNote(id: string) {
    if (notes.some((note) => note.id === id)) selectedId = id
    else error = 'The note this link points to no longer exists.'
  }
</script>

{#if !session}
  <Unlock onunlock={unlock} />
{:else}
  <div class={['app', selected && 'has-selection']}>
    <aside>
      <header>
        <strong>yuzu</strong>
        <button onclick={createNote} disabled={draft !== null}>New note</button>
      </header>
      <ul>
        {#each notes as note (note.id)}
          <li>
            <button class={['note', note.id === selectedId && 'active']} onclick={() => select(note.id)}>
              <SyncIcon state={syncState(note)} />
              <span>{note.title}</span>
            </button>
          </li>
        {:else}
          <li class="muted empty">No notes.</li>
        {/each}
      </ul>
      <footer>
        <span class={['status', (status === 'offline' || status === 'conflict') && 'warning']}>
          {#if status === 'syncing'}Syncing…
          {:else if status === 'offline'}Server unreachable{#if syncedAt !== null}, synced {ago(syncedAt, now)}{/if}
          {:else if status === 'conflict'}Conflict to resolve
          {:else}Synced{#if syncedAt !== null}&nbsp;{ago(syncedAt, now)}{/if}{/if}
          {#if pendingCount && status !== 'syncing'}· {pendingCount} pending{/if}
        </span>
        <button onclick={synchronize} disabled={status === 'syncing' || draft !== null}>Sync</button>
        <button onclick={lock}>Lock</button>
      </footer>
    </aside>

    <main>
      {#if error}<p class="error">{error}</p>{/if}
      {#if selected}
        <header>
          <button class="back" onclick={() => (selectedId = null)} disabled={draft !== null}>←</button>
          <h1>{selected.title}</h1>
          {#if draft === null}
            <button class="primary" onclick={() => (draft = selected.text)}>Edit</button>
            <button class="danger" onclick={deleteNote}>Delete</button>
            {#if DEBUG}<button onclick={makeConflict} disabled={status === 'syncing'} title="Debug: change this note on the server and here">Make a conflict</button>{/if}
          {:else}
            <button class="primary" onclick={finishEditing}>Done</button>
            <button onclick={() => (draft = null)}>Cancel</button>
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
        <p class="muted placeholder">Pick a note, or create one.</p>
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
  .note { display: flex; gap: 0.5rem; align-items: center; width: 100%; text-align: left; border-color: transparent; background: none; }
  .note.active { background: var(--panel); border-color: var(--border); }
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
