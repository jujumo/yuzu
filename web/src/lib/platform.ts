// What differs between the webapp and the installed application: where the cache
// is stored and how the server is reached. Decided at build time (VITE_CLIENT).

import type { Fetch } from './api'
import { OpfsBackend, type FileBackend } from './cache'
import { IS_APP } from './server'
import { useFileSettings } from './settings'

let native: typeof import('./native') | null = null

/** To call once, before the interface starts. */
export async function initPlatform() {
  if (IS_APP) {
    native = await import('./native')
    await useFileSettings(new native.NativeBackend())
  }
}

export async function openBackend(): Promise<FileBackend> {
  return native ? new native.NativeBackend() : OpfsBackend.open()
}

/** The webapp calls its own server; an application's pages come from elsewhere,
 *  so its requests are sent by the application, not by the webview. */
export const platformFetch: Fetch = (url, init) => (native ? native.nativeFetch(url, init) : fetch(url, init))
