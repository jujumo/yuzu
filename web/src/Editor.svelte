<script lang="ts">
  import { markdown } from '@codemirror/lang-markdown'
  import { Prec } from '@codemirror/state'
  import { EditorView, keymap } from '@codemirror/view'
  import { basicSetup } from 'codemirror'
  import { onMount, untrack } from 'svelte'
  import Markdown from './Markdown.svelte'
  import Toolbar, { type Layout } from './Toolbar.svelte'
  import { bold, image, italic, link, type Command } from './lib/commands'
  import { MAX_NOTE_BYTES } from './lib/embed'
  import { imageChips } from './lib/imageChips'
  import { imageToDataUrl } from './lib/images'

  interface Props {
    value: string
    onchange: (value: string) => void
    /** Notes vers lesquelles on peut faire un lien. */
    notes: { id: string; title: string }[]
  }
  let { value, onchange, notes }: Props = $props()

  const LAYOUT_KEY = 'yuzu.layout'
  const narrowQuery = matchMedia('(max-width: 700px)')

  let host: HTMLDivElement
  let preview = $state<HTMLDivElement>()
  let view: EditorView | undefined
  let error = $state('')
  let narrow = $state(narrowQuery.matches)
  let chosen = $state<Layout>((localStorage.getItem(LAYOUT_KEY) as Layout | null) ?? 'split')
  let layout = $derived<Layout>(chosen === 'split' && narrow ? 'editor' : chosen)

  // l'aperçu suit la frappe avec un léger retard, pour ne pas tout recalculer à chaque touche
  let previewText = $state(untrack(() => value))
  $effect(() => {
    const text = value
    const timer = setTimeout(() => (previewText = text), 150)
    return () => clearTimeout(timer)
  })

  function setLayout(next: Layout) {
    chosen = next
    localStorage.setItem(LAYOUT_KEY, next)
    if (next !== 'preview') requestAnimationFrame(() => view?.focus())
  }

  function run(command: Command): boolean {
    if (!view) return false
    view.dispatch(command(view.state))
    view.focus()
    return true
  }

  async function insertImage(file: Blob & { name?: string }, at?: number) {
    error = ''
    try {
      const dataUrl = await imageToDataUrl(file)
      if (!view) return
      if (view.state.doc.length + dataUrl.length > MAX_NOTE_BYTES) {
        throw new Error('Image refusée : la note dépasserait 8 Mo. Réduis l\'image, ou répartis les images sur plusieurs notes.')
      }
      run(image(file.name ?? 'image', dataUrl, at === undefined ? undefined : Math.min(at, view.state.doc.length)))
    } catch (e) {
      error = e instanceof Error ? e.message : String(e)
    }
  }

  const images = (data: DataTransfer | null) => [...(data?.files ?? [])].filter((file) => file.type.startsWith('image/'))

  /** Défilement de l'aperçu calé sur celui de l'éditeur, en proportion. */
  function syncScroll() {
    if (!view || !preview) return
    const source = view.scrollDOM
    const ratio = source.scrollTop / Math.max(1, source.scrollHeight - source.clientHeight)
    preview.scrollTop = ratio * (preview.scrollHeight - preview.clientHeight)
  }

  onMount(() => {
    const editor = new EditorView({
      doc: value,
      parent: host,
      extensions: [
        Prec.high(keymap.of([
          { key: 'Mod-b', run: () => run(bold) },
          { key: 'Mod-i', run: () => run(italic) },
          { key: 'Mod-k', run: () => run(link) },
        ])),
        basicSetup,
        markdown(),
        imageChips,
        EditorView.lineWrapping,
        EditorView.domEventHandlers({
          paste(event) {
            const files = images(event.clipboardData)
            if (!files.length) return false
            event.preventDefault()
            files.forEach((file) => insertImage(file))
            return true
          },
          drop(event, target) {
            const files = images(event.dataTransfer)
            if (!files.length) return false
            event.preventDefault()
            const at = target.posAtCoords({ x: event.clientX, y: event.clientY }) ?? undefined
            files.forEach((file) => insertImage(file, at))
            return true
          },
        }),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) onchange(update.state.doc.toString())
        }),
      ],
    })
    view = editor
    editor.scrollDOM.addEventListener('scroll', syncScroll, { passive: true })
    const onNarrow = () => (narrow = narrowQuery.matches)
    narrowQuery.addEventListener('change', onNarrow)
    editor.focus()
    return () => {
      narrowQuery.removeEventListener('change', onNarrow)
      editor.destroy()
      view = undefined
    }
  })
</script>

<div class="edit">
  <Toolbar {run} onimage={insertImage} {notes} {layout} onlayout={setLayout} {narrow} />
  {#if error}<p class="error">{error}</p>{/if}
  <div class={['panes', layout]}>
    <div class="editor" bind:this={host}></div>
    {#if layout !== 'editor'}
      <div class="preview" bind:this={preview}><Markdown text={previewText} /></div>
    {/if}
  </div>
</div>

<style>
  .edit { display: flex; flex-direction: column; flex: 1; min-height: 0; }
  .error { margin: 0; padding: 0.4rem 1rem; }
  .panes { flex: 1; min-height: 0; display: grid; grid-template-columns: minmax(0, 1fr); grid-template-rows: minmax(0, 1fr); }
  .panes.split { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); }
  .panes.preview .editor { display: none; }
  .editor { min-height: 0; overflow: auto; background: var(--panel); }
  .editor :global(.cm-editor) { height: 100%; }
  .editor :global(.cm-editor.cm-focused) { outline: none; }
  .editor :global(.cm-image-chip) { padding: 0 0.4rem; border: 1px solid var(--border); border-radius: 999px; color: var(--muted); font-size: 0.85em; }
  .preview { min-height: 0; overflow: auto; padding: 1rem 1.5rem; }
  .panes.split .preview { border-left: 1px solid var(--border); }
</style>
