<script lang="ts">
  import { maskDataUrls } from './lib/embed'
  import type { Resolution } from './lib/sync'

  interface Props {
    title: string
    /** null = supprimée de ce côté. */
    mine: string | null
    theirs: string | null
    onchoice: (choice: Resolution | null) => void
  }
  let { title, mine, theirs, onchoice }: Props = $props()
</script>

<div class="backdrop">
  <div class="dialog" role="dialog" aria-modal="true" aria-labelledby="conflict-title">
    <h2 id="conflict-title">Conflit sur « {title} »</h2>
    <p>Cette note a changé sur le serveur depuis ta dernière synchronisation. Que faire ?</p>
    <div class="versions">
      <section>
        <h3>Ma version</h3>
        {#if mine === null}<p class="muted">Supprimée sur cet appareil.</p>{:else}<pre>{maskDataUrls(mine)}</pre>{/if}
      </section>
      <section>
        <h3>Version du serveur</h3>
        {#if theirs === null}<p class="muted">Supprimée sur le serveur.</p>{:else}<pre>{maskDataUrls(theirs)}</pre>{/if}
      </section>
    </div>
    <div class="actions">
      <button onclick={() => onchoice('mine')}>Garder ma version</button>
      <button onclick={() => onchoice('theirs')}>Garder celle du serveur</button>
      {#if mine !== null && theirs !== null}
        <button class="primary" onclick={() => onchoice('both')}>Garder les deux</button>
      {/if}
      <button onclick={() => onchoice(null)}>Plus tard</button>
    </div>
    <p class="muted">Sans historique, la version non gardée est définitivement perdue.</p>
  </div>
</div>

<style>
  .backdrop {
    position: fixed;
    inset: 0;
    background: rgb(0 0 0 / 0.5);
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 1rem;
    z-index: 10;
  }
  .dialog {
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: 10px;
    padding: 1.2rem;
    width: min(60rem, 100%);
    max-height: 100%;
    overflow: auto;
  }
  h2 { margin-top: 0; }
  .versions { display: grid; grid-template-columns: repeat(auto-fit, minmax(16rem, 1fr)); gap: 1rem; }
  h3 { margin: 0 0 0.4rem; font-size: 1rem; }
  pre {
    margin: 0;
    padding: 0.6rem;
    max-height: 40vh;
    overflow: auto;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    background: var(--panel);
    border: 1px solid var(--border);
    border-radius: 6px;
  }
  .actions { display: flex; flex-wrap: wrap; gap: 0.5rem; margin-top: 1rem; }
</style>
