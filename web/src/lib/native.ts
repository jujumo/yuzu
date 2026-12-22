// Installed application only: the cache and the HTTP requests go through the
// Rust side (app/src-tauri/src/main.rs). Loaded by platform.ts, never by the webapp.

import { invoke } from '@tauri-apps/api/core'
import type { FileBackend } from './cache'
import { describeRequest, readResponse } from './nativeHttp'

/** Files in the application's data folder, replaced in one step on each write. */
export class NativeBackend implements FileBackend {
  async read(name: string) {
    try {
      return new Uint8Array(await invoke<ArrayBuffer>('store_read', { name }))
    } catch (error) {
      if (error === 'not-found') return null
      throw new Error(`cannot read ${name}: ${error}`)
    }
  }

  async write(name: string, data: Uint8Array) {
    await invoke('store_write', data, { headers: { 'x-yuzu-name': name } })
  }

  async remove(name: string) {
    await invoke('store_remove', { name })
  }
}

/** Stands in for fetch: same answers, and a rejection when the server is unreachable. */
export async function nativeFetch(url: string, init?: RequestInit): Promise<Response> {
  const { described, body } = describeRequest(url, init)
  return readResponse(await invoke<ArrayBuffer>('http_request', body, { headers: { 'x-yuzu-request': described } }))
}
