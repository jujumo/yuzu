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

export interface AppDownload {
  label: string
  path: string
  /** What the server's Content-Type holds when the file is there. */
  type: string
}

/** Where the webapp's server offers the installed applications, if it has them (make app-windows,
 *  make app-android, make app-linux). An application will call the same address as the page: over plain HTTP, only
 *  its debug build can. */
export function appDownloads(protocol = location.protocol): AppDownload[] {
  const windows = { label: 'Windows application', type: 'zip' }
  const android = { label: 'Android application', type: 'android' }
  // Linux: an AppImage, which carries its own webview, or the program alone.
  const appImage = { label: 'Linux application (AppImage)', type: 'appimage' }
  const program = { label: 'Linux application (tar.gz)', type: 'tar' }
  if (protocol === 'http:') {
    return [
      { ...windows, path: '/download/yuzu-windows-debug.zip' },
      { ...android, path: '/download/yuzu-android-debug.apk' },
      { ...appImage, path: '/download/yuzu-linux-debug.AppImage' },
      { ...program, path: '/download/yuzu-linux-debug.tar.gz' },
    ]
  }
  return [
    { ...windows, path: '/download/yuzu-windows.zip' },
    { ...android, path: '/download/yuzu-android.apk' },
    { ...appImage, path: '/download/yuzu-linux.AppImage' },
    { ...program, path: '/download/yuzu-linux.tar.gz' },
    // The Android application ignores the authorities installed on the phone: behind the
    // self-signed HTTPS of make debug, only its debug build, which does not check the
    // certificate, can reach the server.
    { ...android, label: 'Android application for a self-signed or plain HTTP server', path: '/download/yuzu-android-debug.apk' },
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
