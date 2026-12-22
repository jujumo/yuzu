<script lang="ts">
  interface Props {
    /** Returns 'create' if the server has no vault yet: the password must then be confirmed. */
    onunlock: (password: string, create: boolean) => Promise<'ok' | 'create'>
  }
  let { onunlock }: Props = $props()

  let password = $state('')
  let confirmation = $state('')
  let creating = $state(false)
  let busy = $state(false)
  let error = $state('')

  async function submit(event: SubmitEvent) {
    event.preventDefault()
    error = ''
    if (creating && password !== confirmation) {
      error = 'The two passwords do not match.'
      return
    }
    busy = true
    try {
      if ((await onunlock(password, creating)) === 'create') creating = true
    } catch (e) {
      error = e instanceof Error ? e.message : String(e)
    } finally {
      busy = false
    }
  }
</script>

<form onsubmit={submit}>
  <h1>yuzu</h1>
  <label>
    Password
    <!-- svelte-ignore a11y_autofocus -->
    <input type="password" bind:value={password} required autofocus autocomplete="current-password" />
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
</style>
