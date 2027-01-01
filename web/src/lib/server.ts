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

export type AppOs = 'windows' | 'android' | 'linux'

export interface AppDownload {
  os: AppOs
  label: string
  path: string
  /** The same application, built to also accept a server in plain HTTP or with a self-signed certificate. */
  debugPath: string
  /** What the server's Content-Type holds when the file is there. */
  type: string
}

/** Where the webapp's server offers the installed applications, if it has them (make app-windows,
 *  make app-android, make app-linux). Each comes in two builds, and the page offers those the server has:
 *  over plain HTTP or behind a self-signed certificate, only the debug build can call the server. */
export function appDownloads(): AppDownload[] {
  const offer = (os: AppOs, label: string, type: string, name: string, extension: string): AppDownload => ({
    os,
    label,
    type,
    path: `/download/${name}.${extension}`,
    debugPath: `/download/${name}-debug.${extension}`,
  })
  return [
    offer('windows', 'Windows', 'zip', 'yuzu-windows', 'zip'),
    offer('android', 'Android', 'android', 'yuzu-android', 'apk'),
    // Linux: an AppImage, which carries its own webview, or the program alone; for x86-64, then for 64-bit ARM.
    offer('linux', 'Linux (AppImage)', 'appimage', 'yuzu-linux', 'AppImage'),
    offer('linux', 'Linux (tar.gz)', 'tar', 'yuzu-linux', 'tar.gz'),
    offer('linux', 'Linux ARM (AppImage)', 'appimage', 'yuzu-linux-arm64', 'AppImage'),
    offer('linux', 'Linux ARM (tar.gz)', 'tar', 'yuzu-linux-arm64', 'tar.gz'),
  ]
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
