<!-- The system an installed application is for. -->
<script lang="ts" module>
  import type { AppOs } from './lib/server'

  const ICONS: Record<AppOs, string> = {
    // four panes
    windows: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z',
    // robot head
    android: 'M4 18a8 8 0 0 1 16 0zM7.5 6.5l2 3.5M16.5 6.5l-2 3.5M9 14.5h.01M15 14.5h.01',
    // penguin
    linux:
      'M12 3c-2.1 0-3.4 1.7-3.4 4 0 2.2-2.6 4.6-2.6 8.2 0 2.6 1.8 4.3 6 4.3s6-1.7 6-4.3c0-3.6-2.6-6-2.6-8.2 0-2.3-1.3-4-3.4-4z' +
      'M10.6 7h.01M13.4 7h.01M10.8 9.6l1.2 1 1.2-1M9.5 19.2c0-3.5.8-6 2.5-6s2.5 2.5 2.5 6',
  }
</script>

<script lang="ts">
  let { os }: { os: AppOs } = $props()
</script>

<svg viewBox="0 0 24 24" aria-hidden="true">
  <path d={ICONS[os]} />
</svg>

<style>
  svg { width: 1.2em; height: 1.2em; flex: none; fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; }
</style>
