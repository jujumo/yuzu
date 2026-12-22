<script lang="ts">
  import { NOTE_LINK, renderNote } from './lib/render'

  interface Props {
    text: string
    /** Clic sur un lien vers une autre note. */
    onnote?: (id: string) => void
  }
  let { text, onnote }: Props = $props()
  let html = $derived(renderNote(text))

  function click(event: MouseEvent) {
    const href = (event.target as Element).closest('a')?.getAttribute('href')
    if (!href?.startsWith(NOTE_LINK)) return
    event.preventDefault()
    onnote?.(href.slice(NOTE_LINK.length))
  }
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="markdown" onclick={click}>{@html html}</div>
