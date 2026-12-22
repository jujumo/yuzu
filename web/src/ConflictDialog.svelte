<script lang="ts" module>
  /** Keep one side, keep both as two notes, or send the text put together in the dialog. */
  export type ConflictChoice = 'mine' | 'theirs' | 'both' | { text: string }
</script>

<script lang="ts">
  import { markdown } from '@codemirror/lang-markdown'
  import { getChunks, unifiedMergeView } from '@codemirror/merge'
  import { EditorView } from '@codemirror/view'
  import { basicSetup } from 'codemirror'
  import { onMount } from 'svelte'
  import { imageChips } from './lib/imageChips'

  interface Props {
    title: string
    /** null = deleted on this side. */
    mine: string | null
    theirs: string | null
    onchoice: (choice: ConflictChoice | null) => void
  }
  let { title, mine, theirs, onchoice }: Props = $props()

  let host = $state<HTMLDivElement>()
  let view: EditorView | undefined
  /** Differences the user has not settled yet. */
  let remaining = $state(0)

  function chunkButton(type: 'accept' | 'reject', action: (event: MouseEvent) => void) {
    const button = document.createElement('button')
    button.name = type
    // the editor holds my version: accepting a chunk keeps it, rejecting takes the server's
    button.textContent = type === 'accept' ? 'Mine' : 'Server'
    button.onmousedown = action
    return button
  }

  onMount(() => {
    if (mine === null || theirs === null || !host) return
    const editor = new EditorView({
      doc: mine,
      parent: host,
      extensions: [
        basicSetup,
        markdown(),
        imageChips,
        EditorView.lineWrapping,
        unifiedMergeView({
          original: theirs,
          mergeControls: chunkButton,
          // embedded images make very long lines: give up on a precise diff rather than freeze
          diffConfig: { scanLimit: 500, timeout: 300 },
        }),
        EditorView.updateListener.of((update) => {
          remaining = getChunks(update.state)?.chunks.length ?? 0
        }),
      ],
    })
    view = editor
    remaining = getChunks(editor.state)?.chunks.length ?? 0
    return () => {
      editor.destroy()
      view = undefined
    }
  })
</script>

<div class="backdrop">
  <div class="dialog" role="dialog" aria-modal="true" aria-labelledby="conflict-title">
    <h2 id="conflict-title">Conflict on “{title}”</h2>
    {#if mine !== null && theirs !== null}
      <p>
        This note has changed on the server since your last sync. Below is your version; where it differs, the
        server's text is shown above yours. For each difference choose <strong>Mine</strong> or
        <strong>Server</strong>, or edit the text directly.
      </p>
      <div class="merge" bind:this={host}></div>
      <p class="muted">
        {#if remaining}{remaining} difference(s) left: they keep your version unless you choose otherwise.
        {:else}Every difference is settled.{/if}
      </p>
      <div class="actions">
        <button class="primary" onclick={() => view && onchoice({ text: view.state.doc.toString() })}>Merge and send</button>
        <button onclick={() => onchoice('mine')}>All mine</button>
        <button onclick={() => onchoice('theirs')}>All server</button>
        <button onclick={() => onchoice('both')}>Keep both</button>
        <button onclick={() => onchoice(null)}>Later</button>
      </div>
    {:else}
      <p>
        {#if mine === null}You deleted this note on this device, but it has changed on the server since your last sync.
        {:else}You changed this note, but it has been deleted on the server since your last sync.{/if}
        What should be done?
      </p>
      <div class="actions">
        <button onclick={() => onchoice('mine')}>{mine === null ? 'Delete it' : 'Keep my version'}</button>
        <button onclick={() => onchoice('theirs')}>{theirs === null ? 'Delete it' : 'Keep the server version'}</button>
        <button onclick={() => onchoice(null)}>Later</button>
      </div>
    {/if}
    <p class="muted">There is no history: what you do not keep is lost for good.</p>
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
  .merge {
    max-height: 55vh;
    overflow: auto;
    background: var(--panel);
    border: 1px solid var(--border);
    border-radius: 6px;
  }
  .merge :global(.cm-editor.cm-focused) { outline: none; }
  .merge :global(.cm-image-chip) { padding: 0 0.4rem; border: 1px solid var(--border); border-radius: 999px; color: var(--muted); font-size: 0.85em; }
  /* the server's text is not editable, so its embedded images show as raw base64: keep them from filling the screen */
  .merge :global(.cm-deletedLine) { max-height: 9em; overflow: auto; overflow-wrap: anywhere; }
  .merge :global(.cm-chunkButtons button) { padding: 0.1rem 0.5rem; font-size: 0.85em; }
  .actions { display: flex; flex-wrap: wrap; gap: 0.5rem; margin-top: 1rem; }
</style>
