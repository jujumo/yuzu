<script lang="ts">
  interface Props {
    /** Renvoie 'create' si le serveur n'a pas encore de coffre : il faut alors confirmer le mot de passe. */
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
      error = 'Les deux mots de passe sont différents.'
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
    Mot de passe
    <!-- svelte-ignore a11y_autofocus -->
    <input type="password" bind:value={password} required autofocus autocomplete="current-password" />
  </label>
  {#if creating}
    <p>Ce serveur n'a pas encore de coffre. Confirme le mot de passe pour le créer.</p>
    <p class="muted">Ce mot de passe ne peut pas être récupéré : sans lui, les notes sont perdues.</p>
    <label>
      Confirmation
      <input type="password" bind:value={confirmation} required autocomplete="new-password" />
    </label>
  {/if}
  {#if error}<p class="error">{error}</p>{/if}
  <button class="primary" disabled={busy}>
    {busy ? 'Déverrouillage…' : creating ? 'Créer le coffre' : 'Déverrouiller'}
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
