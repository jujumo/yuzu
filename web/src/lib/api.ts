// HTTP client for the encrypted file store.

export class Offline extends Error {
  /** Why the server could not be reached, when the client knows it. */
  constructor(message = 'server unreachable', readonly reason = '') {
    super(message)
  }
}
export class Unauthorized extends Error {}

export interface RemoteFile {
  data: Uint8Array
  version: string
}

export interface Api {
  list(): Promise<{ id: string; version: string }[]>
  /** null if the file does not exist on the server. */
  get(id: string): Promise<RemoteFile | null>
  /** base = version the write is based on, null when creating.
   *  Returns the new version, or null if the server reports a conflict. */
  put(id: string, data: Uint8Array, base: string | null): Promise<string | null>
  /** Returns false if the server reports a conflict. A note that is already gone counts as deleted. */
  remove(id: string, base: string): Promise<boolean>
}

const etagOf = (response: Response) => (response.headers.get('ETag') ?? '').replaceAll('"', '')

const toBase64 = (data: Uint8Array) => btoa(Array.from(data, (byte) => String.fromCharCode(byte)).join(''))

/** The part of fetch that HttpApi uses. */
export type Fetch = (url: string, init?: RequestInit) => Promise<Response>

export class HttpApi implements Api {
  /** Access token, derived from the password (see deriveToken). */
  token = ''

  constructor(
    private baseUrl = '',
    private send: Fetch = (url, init) => fetch(url, init),
  ) {}

  private async request(path: string, init: RequestInit = {}): Promise<Response> {
    let response: Response
    try {
      response = await this.send(this.baseUrl + path, {
        ...init,
        cache: 'no-store',
        headers: { ...init.headers, Authorization: `Bearer ${this.token}` },
      })
    } catch (error) {
      // an application's Rust side rejects with a plain string
      throw new Offline('server unreachable', error instanceof Error ? error.message : String(error))
    }
    if (response.status === 401) throw new Unauthorized('access denied by the server')
    if (response.status === 429) throw new Error('Too many attempts: try again in a minute.')
    if (response.status >= 500) throw new Offline(`server error ${response.status}`)
    return response
  }

  private static fail(response: Response): never {
    throw new Error(`unexpected response from the server: ${response.status}`)
  }

  private async getFile(path: string): Promise<RemoteFile | null> {
    const response = await this.request(path)
    if (response.status === 404) return null
    if (!response.ok) HttpApi.fail(response)
    return { data: new Uint8Array(await response.arrayBuffer()), version: etagOf(response) }
  }

  private async putFile(path: string, data: Uint8Array, base: string | null): Promise<string | null> {
    const condition: Record<string, string> = base === null ? { 'If-None-Match': '*' } : { 'If-Match': `"${base}"` }
    const response = await this.request(path, { method: 'PUT', body: data as BodyInit, headers: condition })
    if (response.status === 412) return null
    if (!response.ok) HttpApi.fail(response)
    return etagOf(response)
  }

  async list() {
    const response = await this.request('/api/files')
    if (!response.ok) HttpApi.fail(response)
    return (await response.json()) as { id: string; version: string }[]
  }

  get(id: string) {
    return this.getFile(`/api/files/${id}`)
  }

  put(id: string, data: Uint8Array, base: string | null) {
    return this.putFile(`/api/files/${id}`, data, base)
  }

  async remove(id: string, base: string) {
    const response = await this.request(`/api/files/${id}`, { method: 'DELETE', headers: { 'If-Match': `"${base}"` } })
    if (response.status === 412) return false
    if (!response.ok && response.status !== 404) HttpApi.fail(response)
    return true
  }

  getVaultKey() {
    return this.getFile('/api/vault-key')
  }

  /** Salt used to derive the access token; null if the server has no vault yet. */
  async getSalt(): Promise<string | null> {
    const response = await this.request('/api/auth')
    // Any web server can answer 404 or a page: check that this one is yuzu.
    const body = (await response.json().catch(() => null)) as { salt?: unknown; detail?: unknown } | null
    if (response.status === 404 && body?.detail === 'no vault') return null
    if (!response.ok || typeof body?.salt !== 'string') throw new Error('There is no yuzu server at this address.')
    return body.salt
  }

  /** Creates the vault on the server. Returns false if there already is one. */
  async setup(salt: string, token: string, vaultKey: Uint8Array) {
    const response = await this.request('/api/setup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ salt, token, vault_key: toBase64(vaultKey) }),
    })
    if (response.status === 409) return false
    if (!response.ok) HttpApi.fail(response)
    return true
  }
}
