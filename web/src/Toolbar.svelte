<script lang="ts" module>
  export type Layout = 'editor' | 'split' | 'preview'
</script>

<script lang="ts">
  import * as commands from './lib/commands'

  interface Props {
    run: (command: commands.Command) => void
    onimage: (file: File) => void
    /** Notes vers lesquelles on peut faire un lien. */
    notes: { id: string; title: string }[]
    layout: Layout
    onlayout: (layout: Layout) => void
    /** Écran étroit : pas de vue côte à côte. */
    narrow: boolean
  }
  let { run, onimage, notes, layout, onlayout, narrow }: Props = $props()

  const ICONS = {
    link: '<path d="M6.5 9.5l3-3M7 4.5l1-1A2.5 2.5 0 0111.5 7l-1 1M9 11.5l-1 1A2.5 2.5 0 014.5 9l1-1"/>',
    note: '<path d="M4 2h5l3 3v9H4zM9 2v3h3M6 9.5h4M8.5 8L10 9.5 8.5 11"/>',
    code: '<path d="M5.5 4.5L2 8l3.5 3.5M10.5 4.5L14 8l-3.5 3.5"/>',
    image: '<path d="M2 3h12v10H2zM2 11l3.5-3.5 3 3 2-2L14 11"/><circle cx="10.5" cy="6" r="1"/>',
    bullets: '<path d="M6 4h8M6 8h8M6 12h8"/><path d="M2.5 4h.01M2.5 8h.01M2.5 12h.01" stroke-width="2.4"/>',
    numbers: '<path d="M6.5 4h7.5M6.5 8h7.5M6.5 12h7.5"/><text x="1" y="6" font-size="5.5">1</text><text x="1" y="13.5" font-size="5.5">2</text>',
    checks: '<path d="M2.5 2.5h11v11h-11zM5 8l2 2 4-4.5"/>',
    rule: '<path d="M2 8h12"/>',
    table: '<path d="M2 3h12v10H2zM2 6.5h12M2 10h12M8 3v10"/>',
    clock: '<circle cx="8" cy="8" r="6"/><path d="M8 4.5V8l2.5 1.5"/>',
  }

  const editing = $derived(layout !== 'preview')
  let picking = $state(false)
  let filter = $state('')
  let fileInput: HTMLInputElement
  let filterInput = $state<HTMLInputElement>()
  $effect(() => {
    if (picking) filterInput?.focus()
  })

  const fold = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
  let matches = $derived(notes.filter((note) => fold(note.title).includes(fold(filter))))

  function pick(note: { id: string; title: string }) {
    picking = false
    filter = ''
    run(commands.noteLink(note.title, note.id))
  }

  function files() {
    for (const file of fileInput.files ?? []) onimage(file)
    fileInput.value = ''
  }
</script>

{#snippet tool(label: string, command: commands.Command, content: string, icon = true)}
  <button class="tool" title={label} aria-label={label} disabled={!editing} onmousedown={(e) => e.preventDefault()} onclick={() => run(command)}>
    {#if icon}<svg viewBox="0 0 16 16" aria-hidden="true">{@html content}</svg>{:else}{@html content}{/if}
  </button>
{/snippet}

<div class="toolbar" role="toolbar" aria-label="Mise en forme">
  {@render tool('Gras (Ctrl+B)', commands.bold, '<b>G</b>', false)}
  {@render tool('Italique (Ctrl+I)', commands.italic, '<i>I</i>', false)}
  {@render tool('Lien (Ctrl+K)', commands.link, ICONS.link)}
  <span class="anchor">
    <button class="tool" title="Lien vers une note" aria-label="Lien vers une note" aria-expanded={picking} disabled={!editing} onclick={() => (picking = !picking)}>
      <svg viewBox="0 0 16 16" aria-hidden="true">{@html ICONS.note}</svg>
    </button>
    {#if picking}
      <div class="picker">
        <input placeholder="Chercher une note…" bind:value={filter} bind:this={filterInput}
          onkeydown={(e) => {
            if (e.key === 'Escape') picking = false
            if (e.key === 'Enter' && matches.length) pick(matches[0])
          }} />
        <ul>
          {#each matches as note (note.id)}
            <li><button onclick={() => pick(note)}>{note.title}</button></li>
          {:else}
            <li class="muted">Aucune note.</li>
          {/each}
        </ul>
      </div>
    {/if}
  </span>
  {@render tool('Code', commands.code, ICONS.code)}
  <button class="tool" title="Insérer une image" aria-label="Insérer une image" disabled={!editing} onclick={() => fileInput.click()}>
    <svg viewBox="0 0 16 16" aria-hidden="true">{@html ICONS.image}</svg>
  </button>
  <input type="file" accept="image/*" multiple hidden bind:this={fileInput} onchange={files} />
  <span class="separator"></span>
  {@render tool('Liste à puces', commands.bulletList, ICONS.bullets)}
  {@render tool('Liste numérotée', commands.numberedList, ICONS.numbers)}
  {@render tool('Cases à cocher', commands.checkList, ICONS.checks)}
  {@render tool('Titre', commands.heading, '<b>H</b>', false)}
  {@render tool('Ligne horizontale', commands.horizontalRule, ICONS.rule)}
  {@render tool('Tableau', commands.table, ICONS.table)}
  {@render tool('Date et heure', commands.dateTime(), ICONS.clock)}

  <span class="layouts" role="group" aria-label="Affichage">
    <button class={[layout === 'editor' && 'on']} aria-pressed={layout === 'editor'} onclick={() => onlayout('editor')}>Éditeur</button>
    {#if !narrow}
      <button class={[layout === 'split' && 'on']} aria-pressed={layout === 'split'} onclick={() => onlayout('split')}>Côte à côte</button>
    {/if}
    <button class={[layout === 'preview' && 'on']} aria-pressed={layout === 'preview'} onclick={() => onlayout('preview')}>Aperçu</button>
  </span>
</div>

<style>
  .toolbar { display: flex; flex-wrap: wrap; align-items: center; gap: 0.2rem; padding: 0.35rem 0.6rem; border-bottom: 1px solid var(--border); }
  .tool { width: 2rem; height: 2rem; padding: 0; display: inline-flex; align-items: center; justify-content: center; border-color: transparent; background: none; }
  .tool svg { width: 1.1rem; height: 1.1rem; fill: none; stroke: currentColor; stroke-width: 1.4; stroke-linecap: round; stroke-linejoin: round; }
  .tool svg :global(text) { fill: currentColor; stroke: none; font-family: inherit; font-weight: 600; }
  .separator { width: 1px; height: 1.4rem; margin: 0 0.25rem; background: var(--border); }
  .anchor { position: relative; }
  .picker { position: absolute; top: 100%; left: 0; z-index: 5; width: 16rem; padding: 0.4rem; background: var(--bg); border: 1px solid var(--border); border-radius: 6px; box-shadow: 0 4px 12px rgb(0 0 0 / 0.2); }
  .picker ul { list-style: none; margin: 0.3rem 0 0; padding: 0; max-height: 14rem; overflow: auto; }
  .picker li button { width: 100%; text-align: left; border-color: transparent; background: none; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .picker li.muted { padding: 0.4rem; }
  .layouts { margin-left: auto; display: inline-flex; }
  .layouts button { border-radius: 0; padding: 0.25rem 0.6rem; font-size: 0.85rem; }
  .layouts button + button { border-left: 0; }
  .layouts button:first-child { border-radius: 6px 0 0 6px; }
  .layouts button:last-child { border-radius: 0 6px 6px 0; }
  .layouts button.on { background: var(--accent); border-color: var(--accent); color: var(--bg); }
</style>
