// Small values remembered between launches: the server address and its salt.
// The webapp keeps them in localStorage. The installed application keeps them in
// a file of its data folder, next to the cache, so that they last as long as it.

import type { FileBackend } from './cache'

const FILE = 'settings.json'

let backend: FileBackend | null = null
let values = new Map<string, string>()

/** Application only, before anything reads a setting. */
export async function useFileSettings(files: FileBackend) {
  const raw = await files.read(FILE)
  values = new Map(raw ? Object.entries(JSON.parse(new TextDecoder().decode(raw)) as Record<string, string>) : [])
  backend = files
}

export function getSetting(key: string): string | null {
  return backend ? (values.get(key) ?? null) : localStorage.getItem(key)
}

export async function setSetting(key: string, value: string) {
  if (!backend) return localStorage.setItem(key, value)
  values.set(key, value)
  await backend.write(FILE, new TextEncoder().encode(JSON.stringify(Object.fromEntries(values))))
}
