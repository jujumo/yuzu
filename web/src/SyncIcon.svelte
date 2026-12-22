<!-- Where the latest version of a note is: unsaved draft, local cache, or server. -->
<script lang="ts" module>
  export type SyncState = 'draft' | 'local' | 'synced'

  const ICONS = {
    // pencil
    draft: { label: 'Being edited, not saved yet', path: 'M4 20l1-4L16 5l3 3L8 19zM14 7l3 3' },
    // computer
    local: { label: 'Saved on this device, not on the server yet', path: 'M5 5h14v11H5zM2 19h20' },
    // cloud
    synced: { label: 'Synced with the server', path: 'M7 18a4 4 0 0 1-.5-8A6 6 0 0 1 18 9.5a4.3 4.3 0 0 1-.5 8.5z' },
  }
</script>

<script lang="ts">
  let { state }: { state: SyncState } = $props()
  let icon = $derived(ICONS[state])
</script>

<svg class={state} viewBox="0 0 24 24" role="img" aria-label={icon.label}>
  <title>{icon.label}</title>
  <path d={icon.path} />
</svg>

<style>
  svg { width: 1em; height: 1em; flex: none; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
  .draft { color: var(--state-draft); }
  .local { color: var(--state-local); }
  .synced { color: var(--state-synced); }
</style>
