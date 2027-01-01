<script lang="ts">
  import OsIcon from './OsIcon.svelte'
  import { appDownloads, IS_APP, type AppDownload, normalizeServerUrl, serverUrl } from './lib/server'

  interface Props {
    /** Returns 'create' if the server has no vault yet: the password must then be confirmed. */
    onunlock: (password: string, create: boolean, server: string) => Promise<'ok' | 'create'>
  }
  let { onunlock }: Props = $props()

  /** The build, set by the Makefile; none with `npm run dev`. */
  const VERSION = import.meta.env.VITE_VERSION || 'dev'

  const knownServer = serverUrl()
  let editingServer = $state(knownServer === null)
  let address = $state(knownServer ?? '')
  let password = $state('')
  let confirmation = $state('')
  let creating = $state(false)
  let busy = $state(false)
  let error = $state('')

  // Webapp only: links to the installed applications that this server has, in the builds it has.
  interface Download extends AppDownload {
    release: boolean
    debug: boolean
  }
  let downloads = $state<Download[]>([])
  if (!IS_APP) {
    const present = (path: string, type: string) =>
      fetch(path, { method: 'HEAD' })
        // a development server answers any address with the webapp's page
        .then((response) => response.ok && !!response.headers.get('Content-Type')?.includes(type))
        .catch(() => false)
    Promise.all(
      appDownloads().map(async (offer) => {
        const [release, debug] = await Promise.all([present(offer.path, offer.type), present(offer.debugPath, offer.type)])
        return { ...offer, release, debug }
      }),
    ).then((offers) => (downloads = offers.filter((offer) => offer.release || offer.debug)))
  }

  /** "Create the vault" was the answer of the previous address. */
  function addressChanged() {
    creating = false
    confirmation = ''
    error = ''
  }

  function cancelServerChange() {
    address = knownServer ?? ''
    editingServer = false
    addressChanged()
  }

  async function submit(event: SubmitEvent) {
    event.preventDefault()
    error = ''
    if (creating && password !== confirmation) {
      error = 'The two passwords do not match.'
      return
    }
    busy = true
    try {
      const server = editingServer ? normalizeServerUrl(address) : knownServer!
      if ((await onunlock(password, creating, server)) === 'create') creating = true
    } catch (e) {
      error = e instanceof Error ? e.message : String(e)
    } finally {
      busy = false
    }
  }
</script>

<form onsubmit={submit}>
  <h1>yuzu</h1>
  {#if editingServer}
    <label>
      Server address
      <!-- svelte-ignore a11y_autofocus -->
      <input
        bind:value={address}
        oninput={addressChanged}
        required
        autofocus
        disabled={busy}
        inputmode="url"
        autocapitalize="off"
        autocomplete="off"
        spellcheck="false"
        placeholder="https://notes.example.org"
      />
    </label>
    {#if knownServer !== null}
      <button type="button" onclick={cancelServerChange} disabled={busy}>Keep {knownServer}</button>
    {/if}
  {:else}
    <p class="server muted">
      <span>{knownServer}</span>
      {#if IS_APP}<button type="button" onclick={() => (editingServer = true)} disabled={busy}>Change</button>{/if}
    </p>
  {/if}
  <label>
    Password
    <!-- svelte-ignore a11y_autofocus -->
    <input type="password" bind:value={password} required autofocus={!editingServer} autocomplete="current-password" />
  </label>
  {#if creating}
    <p>This server has no vault yet. Confirm the password to create it.</p>
    <p class="muted">This password cannot be recovered: without it, the notes are lost.</p>
    <label>
      Confirm password
      <input type="password" bind:value={confirmation} required autocomplete="new-password" />
    </label>
  {/if}
  {#if error}<p class="error">{error}</p>{/if}
  <button class="primary" disabled={busy}>
    {busy ? 'Unlocking…' : creating ? 'Create the vault' : 'Unlock'}
  </button>
  {#if downloads.length}
    <section class="downloads muted">
      <p>Works offline, with the application:</p>
      <ul>
        {#each downloads as offer (offer.path)}
          <li>
            <OsIcon os={offer.os} />
            {#if offer.release}<a href={offer.path} download>{offer.label}</a>{:else}<span>{offer.label}</span>{/if}
            {#if offer.debug}<a class="debug" href={offer.debugPath} download>debug</a>{/if}
          </li>
        {/each}
      </ul>
      {#if downloads.some((offer) => offer.debug)}
        <p class="note">debug: for a server in plain HTTP or with a self-signed certificate.</p>
      {/if}
    </section>
  {/if}
  <p class="version muted">{VERSION}</p>
</form>

<style>
  form {
    max-width: 22rem;
    margin: 10vh auto;
    padding: 1.5rem;
    display: flex;
    flex-direction: column;
    gap: 1rem;
  }
  h1 { margin: 0; color: var(--accent); }
  label { display: flex; flex-direction: column; gap: 0.3rem; }
  p { margin: 0; }
  .downloads { display: flex; flex-direction: column; gap: 0.4rem; }
  ul { margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: 0.3rem; }
  li { display: flex; align-items: center; gap: 0.5rem; }
  .debug { margin-left: auto; font-size: 0.85em; }
  .note { font-size: 0.85em; }
  .version { font-size: 0.85em; text-align: center; }
  .server { display: flex; gap: 0.5rem; align-items: center; justify-content: space-between; overflow-wrap: anywhere; }
</style>
