// Address of the yuzu server. The webapp uses the server it was loaded from; the
// installed applications (built with VITE_CLIENT=app) ask for it and remember it.

import { getSetting, setSetting } from './settings'

/** Fixed at build time: an application also has a location.origin, but it is not the server. */
export const IS_APP = import.meta.env.VITE_CLIENT === 'app'

/** Plain HTTP is for debug builds only (see ARCHITECTURE.md). */
const ALLOW_HTTP = import.meta.env.DEV || import.meta.env.MODE === 'debug'

const SERVER_KEY = 'yuzu.server'

/** null: an application whose server address has not been set yet. */
export function serverUrl(isApp = IS_APP): string | null {
  return isApp ? getSetting(SERVER_KEY) : location.origin
}

export async function rememberServer(url: string, isApp = IS_APP) {
  if (isApp) await setSetting(SERVER_KEY, url)
}

/** Where the webapp's server offers the Windows application, if it has it (make app-windows).
 *  The application will call the same address as the page: over plain HTTP, only its debug build can. */
export function appDownloadPath(protocol = location.protocol): string {
  return protocol === 'http:' ? '/download/yuzu-windows-debug.zip' : '/download/yuzu-windows.zip'
}

/** Turns what the user typed into an origin such as https://notes.example.org. */
export function normalizeServerUrl(input: string, allowHttp = ALLOW_HTTP): string {
  const text = input.trim()
  let url: URL
  try {
    url = new URL(text.includes('://') ? text : `https://${text}`)
  } catch {
    throw new Error('Invalid server address.')
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error('The server address must start with https://.')
  if (url.protocol === 'http:' && !allowHttp) throw new Error('Plain HTTP is not allowed: the server address must start with https://.')
  if (url.pathname !== '/' || url.search || url.hash || url.username || url.password) {
    throw new Error('The server address must only contain a host name and, if needed, a port.')
  }
  return url.origin
}
